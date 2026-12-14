import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import { InputFrameSchema, hudModelSchema, type MultiplayerHooks, type MultiplayerHooksV2 } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

const SKILL = fileURLToPath(new URL('./SKILL.md', import.meta.url));
const RECIPE = fileURLToPath(new URL('./references/convert-single-to-multiplayer.md', import.meta.url));
const hooks = {
  spawn: true,
  despawn: true,
  snapshot: true,
  applySnapshot: true,
  hud: true,
} satisfies Record<keyof MultiplayerHooks, true>;
const sdkExports = {
  InputFrame: InputFrameSchema.shape,
  HudModel: hudModelSchema,
  MultiplayerHooks: hooks,
  MultiplayerHooksV2: hooks satisfies Record<keyof MultiplayerHooksV2 & keyof MultiplayerHooks, true>,
};

/* T07 §4.4, verbatim: the skill is the only place agents read these rules, so a paraphrase is a regression. */
const RULES = [
  'Input never mutates the world directly: it becomes an `InputFrame` consumed by `applyInput(playerIndex, frame)` in the fixed step.',
  'All per-player state lives in `players: Map<playerIndex, PlayerState>`; no singleton `player`.',
  'Entity ids are host-minted, globally unique strings; never array positions or per-session counters.',
  'Spawn points are design data (`design/spawns.json`), at least `maxPlayers` of them.',
  "Authority is declared, not assumed: a game sets `net.authority` in its manifest (`'per-seat'` or `'host'`) and keeps its simulation deterministic; game logic never assumes a server.",
  '`serializeSnapshot()/applySnapshot()` cover everything visible; transient effects are derived, not synced.',
  'HUD reads `players.get(localPlayerIndex)`; camera rig follows the local avatar.',
  '`tick(seconds)` and `render_game_to_text()` work with `players.length ≥ 2`; under per-seat authority every seat runs the step itself, so the same frames must always produce the same state.',
];

describe('gm-multiplayer-ready skill', () => {
  it('stays within 150 lines and carries the eight rules verbatim', () => {
    const text = readFileSync(SKILL, 'utf8');
    const flat = text.replace(/\n {3}/g, ' ');

    // 120 → 150 with netcode N5: "What a seat may receive" has to name the seven limits a game design must respect,
    // and a pointer to another file is not where an agent building a hidden draw will read them.
    // +3 (2026-12-02): the "Other skills and tools" footer every gm-* skill carries (skills-index.test.ts).
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(153);
    RULES.forEach((rule, index) => expect(flat).toContain(`${index + 1}. ${rule}`));
    expect(text).not.toMatch(/server is authoritative/i);
  });

  it('names only registered gm commands and real contract names', async () => {
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());

    expect(checkSkill(SKILL, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
    expect(checkSkill(RECIPE, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
  }, 300_000);
});
