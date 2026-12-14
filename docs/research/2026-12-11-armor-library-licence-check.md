# 1392 — Armor libraries: licence and fit check of Kevin's liked packs: research

Research only, checked 2026-12-11. Ticket [#1392](https://github.com/its-everdred/open-game-maker/issues/1392).
Source of the shortlist: the 2026-11-26 context dump (`docs/research/2026-11-26-armor-voice-external-games/context-dump.md`
on the `research` branch), sections 3 and 3.1. Kevin's Open Armor Scout votes there were LIKE on N-Hance Newbie
Outfits, N-Hance Fantasy Weapons 1 & 2 and Ryzom MMO Equipment. A like is not approval to buy or import: nothing was
bought, downloaded, installed or accepted. Separate from generated armor (#1375,
`docs/research/2026-11-26-armor-generation.md`).

Labels used: **Documented** (read on a public page, linked), **Reported** (search-index or earlier-research figure,
not re-read on the page itself), **Inferred** (my reading, to confirm), **Open**.

## Outcome

Kevin gets one table per liked pack: price, licence in plain words, AI use, game-maker use, what body it fits and
what it would take to put it on a Dusk Helm hero. Recommendation:

- **Ryzom** is the only one of the four that is free, cleared for AI use and allows export, but its "36 armor plans"
  are **4 meshes per race and sex re-textured three times**, the source is 3ds Max `.max` files, and modified
  pieces must be released under CC-BY-SA. Worth one small fit trial on the NUC (one race, one sex, one set) before
  anything else.
- **N-Hance Newbie Outfits** is starter gear only (4 sets) and cannot be used without a separately sold N-Hance
  base body, which carries its own AI flag. Not a fit for the WoW-style tier breadth on its own. Hold.
- **N-Hance Fantasy Weapons 1 & 2** are the cheapest liked packs ($25.99 / $39.99 listed) and are rigid props, so
  they fit the existing weapon-at-hand-point layer with the least work. Best value of the three N-Hance listings if
  Kevin later approves a purchase.

No purchase, account or terms acceptance is recommended by this doc; each needs Kevin's explicit OK.

## Design

### Per-pack findings

| | N-Hance Newbie Outfits | N-Hance Fantasy Weapons #1 | N-Hance Fantasy Weapons #2 | Ryzom equipment |
|---|---|---|---|---|
| Listing | [Fab](https://www.fab.com/listings/f62f2639-c21d-49d0-9772-719b6d642b56); also [Unity](https://assetstore.unity.com/packages/3d/characters/stylized-fantasy-newbie-outfits-pack-187092), [ArtStation](https://www.artstation.com/marketplace/p/PoMP/stylized-fantasy-newbie-outfits-pack) | [Fab](https://www.fab.com/listings/170089a2-33cf-4ba8-b4ad-f8e46f07cc44) ("Stylized Fantasy Weapons Pack") | [Fab](https://www.fab.com/listings/0e1a076a-ecc4-44f3-8468-97d98200a60d) | [ryzom/ryzomcore_graphics](https://github.com/ryzom/ryzomcore_graphics) (last commit `a75b98d`, 2021-06-24) |
| Price | **Reported** $129.99 on Fab (listing data), $119.99 ArtStation, $129.99 Unity (seen at $64.99 on sale); context dump reported a $38.99 Fab sale | **Reported** $25.99 ("from $25.99" on Fab category page) | **Reported** $39.99 regular; dump reported $11.99 sale | Free |
| Contents | 4 modular equipment sets + 21 weapons, PBR stylized maps (**Reported**, Fab listing text) | 42 weapons, 3 colour variants (**Reported**) | 69 weapons and equipment pieces in 3 colour variants: 5 arrows, 9 one-hand axes, 8 two-hand axes, 17 bows, … (**Reported**) | Per race (Fyros, Matis, Tryker, Zorai) and sex: `armor00`, `armor01`, `caster01`, `civil01` meshes, each with `_c1/_c2/_c3` textures (**Documented**, repo tree); extra male-only `ge_hom_armor02–04` and `ca_hom_armor01–02` |
| Licence | Fab Standard License ([Fab EULA](https://www.fab.com/eula)) | same | same | Dual **CC-BY-SA 3.0** and **Free Art License 1.3** (**Documented**: repo `LICENSE.md` and `README.md`) |
| AI use | Fab "AI use: Yes" **Reported** in the 2026-11-26 dump; not re-read here (fab.com not reachable, see Risks). The required base bodies differ: N-Hance [Stylized Modular Human Male](https://www.fab.com/listings/d9ecacc7-2381-45d9-8d6d-a03d2d7ad687) is **Reported** "Allows usage with AI: No"; [Modular Orc Female](https://www.fab.com/listings/fc97be80-7d47-4ba4-a97d-a8cf82b299bf) **Reported** Yes | **Reported** Yes (dump) | **Reported** Yes (dump) | Allowed: neither licence restricts purpose. **Inferred**: a generation output that adapts a Ryzom piece is a derivative and inherits share-alike |
| Game-maker use (OGM) | Allowed inside a project (Fab EULA: use not limited to Unreal, per earlier research `2026-11-24-armor-alternatives/report.md` on `research`). No standalone redistribution of source files; end users must not be able to extract and reuse them ([licensing summary](https://wiki.licenseware.io/wiki/fab-and-epic-content-licensing/)). **Open**: whether a shared OGM library that lets many games pick the asset counts as one licensee's projects | same | same | Allowed, including commercial and export. Credit Winch Gate, the Ryzom Core restorers and the listed artists (README "Credits") in game credits; any **modified** mesh or texture, and anything needed to use it, must be released under CC-BY-SA 3.0/4.0, FAL 1.3 or GPLv3 (README FAQ). Original OGM assets used alongside stay under their own licence |
| Licence tier | Fab Personal (licensee under US$100k digital-content revenue in 12 months) vs Professional ([licence tier summary](https://wiki.licenseware.io/catalog/metrics/epic-games-fab-licence-tier/)); **Open** which applies to Kevin | same | same | n/a |
| Body / rig | Add-on for N-Hance's Character System: needs at least one N-Hance base (Human, Orc or Dwarf, male or female) bought separately; dump reported $64.99 per human base (**Reported**) | Rigid props | Rigid props | Ryzom's own per-race skeletons (`*_skel_{small,mid,big}_fat.skel`); `.max` sources stored in Git LFS |
| Style vs ask | Kevin's preferred N-Hance look, but **starter tier only**: no plate-to-elaborate progression | Matching weapons | Matching weapons, wider class coverage (bows for Ranger) | Older organic fantasy look; 4 culture sets × 3 colourways, not WoW-style escalating silhouettes |

### What "36 Ryzom armor plans" really is

The [Ryzom armor list](https://forge.ryzom.com/wiki/List_of_armors) names light, medium and heavy lines per race,
each in Standard, Medium Quality and High Quality (4 × 3 × 3 = 36). The art repo has, per race and sex, only four
outfit meshes (`armor00`, `armor01`, `caster01`, `civil01`) and three texture sets each (`_c1`–`_c3`; Fyros male
`armor01` has 12 texture parts per set). **Inferred**: the three quality tiers are recolours of one mesh, and
light/medium/heavy map onto those four meshes; the exact mapping needs the files (NUC check 3). So Ryzom gives about
8 distinct meshes per race (×4 races = ~32, plus 7 male-only extras), with silhouette change only between mesh
families, not between tiers.

### Ryzom conversion path

The source is 3ds Max 2010-era `.max` (Git LFS) with NeL materials; there are no glTF/FBX exports in the repo.
Options found:

- [RyzomBlend](https://sourceforge.net/projects/ryzomblend/) (CC-BY-SA 3.0) reports converted races, ~200 monsters
  and 1,200 animations into Blender. Age and Blender-version support unverified.
- A NeL `.shape` importer for Blender is referenced from the [Ryzom wiki Shape page](https://en.wiki.ryzom.com/wiki/Shape).
- Opening `.max` needs 3ds Max (paid; not proposed).

Effort estimate (**Inferred**, to confirm with NUC check 2): convert one outfit to glTF, retarget skin weights from
Ryzom's skeleton to the Dusk Helm hero rig (Blender Data Transfer plus
[Robust Weight Transfer](https://github.com/sentfromspacevr/robust-weight-transfer), GPL-3, as in the 2026-11-24
alternatives research), fix clipping against our body, then render through the pixel finish. About a day per
outfit for the first one; less after. The converted and refitted files are modifications, so they must carry the
CC-BY-SA notice and be publishable on request.

### Alternatives considered

Covered in the earlier armor-pack research (`2026-11-24-armor-packs/report.md`, `2026-11-24-armor-alternatives/report.md`
on `research`): KayKit (owned, CC0) for look, Polytope bundle and Easy Grind for modular breadth, and generated armor
(#1375). This ticket does not reopen them.

## Interfaces

- Consumes: Kevin's Armor Scout votes (context dump §3.1); generated-armor research (#1375).
- Provides: licence and fit facts for a future pack-intake or purchase decision. No code, contracts or packs change.

## Implementation units

None now (ticket is parked research). If Kevin approves a trial: one Ryzom outfit, one race and sex, converted and
fitted on the NUC per "NUC checks needed" in the PR, reviewed in the normal visual review flow.

## Test scenarios

Docs only; no behaviour changes.

## Data and assets

No files were downloaded. For Ryzom, only the public repo's file list and its `LICENSE.md`/`README.md` text were
read (tree-only fetch, no asset blobs). N-Hance figures come from search-index snapshots of the listings.

## Risks

- **fab.com and assetstore.unity.com could not be fetched from this session** (hosts not on the network allowlist).
  Every N-Hance price and AI flag above is Reported, not re-read. Re-check the listing's licence selector and "AI
  use" field before any decision; prices change with sales.
- **Base-body AI flag.** Newbie Outfits cannot be shown on anything without an N-Hance base; the human male base is
  reported NoAI. Treat the outfit + body combination as NoAI for generation unless both listings say Yes.
- **Web builds expose files.** Fab requires end users not to be able to extract content; a browser game serves its
  GLB/PNG files. Current preference
  [owned-assets-private-use](https://github.com/its-everdred/open-game-maker/blob/main/preferences/owned-assets-private-use.json)
  keeps owned packs to internal use, so this only bites on a public export.
- **Share-alike reach.** If a Ryzom piece is modified (refit, recolour, merged texture atlas), the modified files and
  anything needed to use them must be offered under the free licence. Keep Ryzom-derived files in their own atlas
  so OGM's own art is not pulled in.
- **Look reuse.** Ryzom's gear is recognisable to its players; the licence allows reuse, but the research skill's
  "no iconic look" rule is about copying, not licensed reuse. Fine for Dusk Helm as licensed, credited assets.

## Open questions

| Question | Recommended default | What changes if answered differently |
|---|---|---|
| Try one Ryzom outfit on the Dusk Helm hero? | Yes, one race/sex/set, NUC only | If no, Ryzom stays a style reference only |
| Buy any N-Hance pack? | Not now; if yes, Weapons #2 first ($39.99, bows for Ranger) | Outfits need a base body too (~$195 total reported) and still lack tier breadth |
| Is Kevin on Fab Personal or Professional? | Personal (individual) | Professional tier price applies if not |
