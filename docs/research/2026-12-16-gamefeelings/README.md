# GameFeelings: what it is and how OGM can use it

Kevin (2026-12-16): "scrape this for how we might benefit, https://www.gamefeelings.net/ — plan bake-off with it".
Bake-off: core ticket linked at the end. Read 2026-12-15/16 from the site, its public feed, its API index and the
clips named below.

## What it is

[GameFeelings](https://www.gamefeelings.net/) ("Game Reference & MCP", formerly gamefeel.ing) is a **reference
library of short game clips**, gameplay and UI, each tagged by game, UI element (`hud`, `notification`, `reward`,
`damage-feedback`, `countdown`, `results`, `level-up`, ...), art style, colour and vibe. It is not a technique guide,
course or code library: it has no articles and no code to vendor. The techniques below come from watching its clips.

- **Size:** the public feed lists 1,000 clips (711 gameplay, 289 UI) in three sections: Top Games (`prod`), Demos
  (`wip`, indie works in progress) and Classics. Heavy on Fortnite, Minecraft, Apex, Brawl Stars, Supercell and mobile
  casual. About 200 are **premium**: original recordings by GameFeelings, watchable on the site but metered for agents.
- **MCP** (`https://www.gamefeelings.net/mcp`, OAuth sign-in with Google or X): an agent can search clips by words,
  game, platform or UI tag, **look at a clip's frames**, read and write your saves, collections and timestamped notes,
  load "Skills", deploy a web game to a link, and auto-rig a 3D model. Part of the Free plan, usage resets every
  5 hours; Pro and Max raise limits (Stripe).
- **Developer API** (`/api/v1`, `gfd_` key): pay per call (listed at $0.007 a call, $0.05 a premium clip, $0.01 a
  premium still, with a free allowance listed as `freeUsd: 100` and 25 free premium clips); premium includes frame
  spritesheets.
- **Skills page:** "Skills are being written": guides for shipping to Discord, Poki, CrazyGames and Snapchat. Empty today.

## Licence and terms

No open licence: the clips belong to their publishers or posters, GameFeelings credits and links the source
([terms](https://www.gamefeelings.net/terms)). What the terms allow and forbid:

- **Allowed:** use clips as reference for your own work; "letting your AI agent look at clips to help with your own
  work is fine; that's what the MCP is for."
- **Forbidden:** copying the library or a large part of it, scraping the site, redistributing premium videos or frame
  sheets, training AI models on the clips.

So for OGM: **reference-only**. Agents may study clips through the MCP and link them in tickets and cards; we never
mirror clips into `assets-local`, never put their frames in a shipped game or a committed file, and never send them
to image generation as style references. The review cards may link a clip; they must not embed premium footage.
An account is needed for the MCP; per our rules that is Kevin's to make (no account without the Executor; Free plan,
no spend).

## Top techniques for OGM

Each one is a named, measurable thing a worker can build with what Blobs already has (CSS / Web Animations, the
aura-clash-ui shader, pack fonts), no new art.

1. **Chain count anchored to the clear** — [Puyo Puyo Champions](https://www.gamefeelings.net/clip/TzHSjDWztPTppwM67CYj)
   (free clip). Each chain step pops a small "N chain!" number right where that group burst, lives about half a
   second, then fades; the running total lives elsewhere. The eye stays on the board where the action is.
   OGM: Blobs chain clears. Constraint: the Blobs creator rule "combo text never overlaps the boards" means the pop
   must sit in the gutter beside the cleared row, not on the board.
2. **Manga focus lines + inked stamp** — [Hatsumei Robo Battle](https://www.gamefeelings.net/clip/4280d8a4da4a19ba8f12)
   (free, phone portrait). "KO!" lands as a big ink-outlined stamp over full-screen radial speed lines, for a beat,
   then clears. This is the comic-book punch Kevin asked for on the #3135 combo callout, in a portrait phone game.
   OGM: Blobs big chain and finisher; Goblin Cellar boss kill.
3. **Per-letter stagger with ghost trails** — [Super Shot Soccer](https://www.gamefeelings.net/clip/6e6ddd4fa56bee484c96)
   (free). "GOAL" arrives letter by letter, each letter dragging two or three fading copies of itself, then locks
   into the word. Cheap with CSS (duplicate spans, delayed opacity). OGM: Blobs top-tier callout ("COMBO!",
   "FEVER"), Goblin Cellar level-clear.
4. **Character cut-in on the biggest moment** — Puyo Puyo Champions, same clip (16-chain into all clear): the
   character portrait slides in on a diagonal energy slab across the board for about half a second, then an
   "all clear" stamp stays. OGM: Blobs finisher using the chosen character's existing pack sprite (`fighters.ts`, `data/tiny-roster.js`); no new art, but the sprite is small, so it may read poorly scaled up.
5. **Base × multiplier, then resolve** — Puyo Puyo Champions: during a chain the score line shows "40 × 416" and
   only resolves to the new total when the chain ends. Makes the chain's value readable. OGM: Blobs score panel.
6. **Number storm scaled by value** — [Spellogger](https://www.gamefeelings.net/clip/RO3zXDhGiwJUHEBa6EzQ) (free):
   damage numbers sized by value, crits bigger and gold, many on screen at once, plus a "Combo!" tag. OGM: Goblin
   Cellar hits and boss; gm-game-feel feedback tiers already cover tiering, this adds size-by-value.
7. **Praise word ladder** — [Candy Crush Saga](https://www.gamefeelings.net/clip/223a08f5d433b96d74b9) (premium,
   tagged `combo-cascade`, `praise-callout`; not watched, it counts against the metered quota). A word per cascade
   tier instead of a number. OGM: Blobs, as a later variant of the callout text.

Also useful as a search target rather than a single clip: `uiTags=damage-feedback` (16 clips), `notification` (100),
`reward` (50), `level-up` (10), and tags `combo` and `fighting`.

## Where it maps in OGM

| Item | Skill | Game and moment | Cost to try |
|---|---|---|---|
| Chain count at the clear (1) | gm-game-feel, gm-ui-hud | Blobs chain clears | CSS, one ticket arm |
| Focus lines + stamp (2) | gm-ui-hud, gm-vfx | Blobs chain 5+ and finisher; Goblin Cellar boss kill | CSS/SVG, one arm |
| Letter stagger + trails (3) | gm-ui-hud | Blobs finisher; Goblin Cellar level clear | CSS, one arm |
| Cut-in (4) | gm-ui-hud, gm-vfx | Blobs finisher (existing character sprite) | CSS, optional arm |
| Base × multiplier (5) | gm-ui-hud | Blobs score panel | small, no bake-off needed |
| Number storm (6) | gm-game-feel, gm-combat | Goblin Cellar hits, boss | later Goblin Cellar ticket |
| Reference search over MCP | gm-research, gm-reference-qa, gm-design-mock | any "make it feel like X" note: find 3 clips, look at frames, cite them | Free account (Kevin makes it) |

Suggested resource-list line once the Executor files it on main (not added here):
`[GameFeelings](https://www.gamefeelings.net/) — tagged game UI/gameplay clip library with an MCP (search, frames,
notes) · proprietary, reference use only, no scraping/training · **reference-only** · 2026-12-16 · gm-research, gm-game-feel`.

## What to skip and why

- **Mirroring or bulk-downloading clips:** the terms forbid scraping and copying the library. Look through the MCP,
  link, never store.
- **Premium clips, the Developer API and paid plans:** metered spend; the free clips cover the moments above.
- **Its web-game hosting and auto-rig over MCP:** we have our own games host and Mesh2Motion; uploading meshes or
  games to a third party adds rights questions for nothing.
- **Its Skills (Poki, CrazyGames, Discord, Snapchat):** not written yet, and store distribution is not on our roadmap.
- **Clips as image-generation references:** they are publishers' footage with no `style-reference` rights.

## Bake-off

Core ticket [#3183](https://github.com/its-everdred/open-game-maker/issues/3183): Blobs chain clear and combo callout,
game-feel arms B (chain count at the clear), C (focus lines + stamp), D (letter trails), optional E (cut-in).
