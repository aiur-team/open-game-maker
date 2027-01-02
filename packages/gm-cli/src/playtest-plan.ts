import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { gameManifestSchema } from '@ogm/contracts';
import { overlayDirectory } from '@ogm/contracts/overlay-layout';
import { botControls, botKeys, controlNames, type BotPlan } from '@ogm/gm-verify';
import { z } from 'zod';

export type PlaytestMode = { id: string; taps: string[] };

const sourceManifestSchema = z.looseObject({
  modes: gameManifestSchema.shape.modes,
  controlBindings: gameManifestSchema.shape.controlBindings,
  playArea: z.union([z.literal(false), z.looseObject({ tap: z.string().optional() })]).optional(),
  /* Read loosely: the bot needs only the play set's stick and buttons, and the build checks own the full schema. */
  inputs: z
    .looseObject({
      actions: z.record(z.string(), z.string()).optional(),
      controls: z
        .record(
          z.string(),
          z.looseObject({
            landscape: z.string().optional(),
            stick: z.string().optional(),
            secondStick: z.string().optional(),
            secondStickTap: z.string().optional(),
            secondStickMode: z.string().optional(),
            buttons: z.array(z.looseObject({ action: z.string() })).optional(),
          }),
        )
        .optional(),
    })
    .optional(),
});

/** The game folder the caller named, or its overlay when they named an overlay fork's root. */
export function playtestGame(cwd: string, named: string): string {
  const folder = resolve(cwd, named);
  return overlayDirectory(folder) ?? folder;
}

/**
 * The modes `gm qa playtest` plays and the keys its bot may press, from the game's `gm.manifest.json`. A game that
 * lists no modes yet is played once along its `playArea.tap` path, with a note saying so. A game that binds no keys
 * but declares on-screen controls (`inputs.controls`) is played through that stick and those buttons, and needs no
 * board.
 */
export function readPlaytestPlan(
  game: string,
  choice: { all: boolean; mode?: string },
): BotPlan & {
  modes: PlaytestMode[];
  board: boolean | 'optional';
  notes: string[];
} {
  const path = join(game, 'gm.manifest.json');
  if (!existsSync(path)) throw new Error(`no gm.manifest.json in ${game}`);
  const parsed = sourceManifestSchema.safeParse(JSON.parse(readFileSync(path, 'utf8')));
  if (!parsed.success) throw new Error(`gm.manifest.json: ${z.prettifyError(parsed.error).replace(/\s*\n\s*/g, ' ')}`);
  const manifest = parsed.data;
  const notes: string[] = [];
  const taps = (tap: string) => tap.split('>').map((text) => text.trim());
  let modes: PlaytestMode[] = (manifest.modes ?? []).map((mode) => ({ id: mode.id, taps: taps(mode.tap) }));
  if (!modes.length) {
    const tap = manifest.playArea ? manifest.playArea.tap : undefined;
    modes = [{ id: 'play', taps: tap ? taps(tap) : [] }];
    notes.push('gm.manifest.json lists no modes: played one path only; add "modes" to cover every mode');
  }
  if (choice.mode !== undefined) {
    const mode = modes.find((item) => item.id === choice.mode);
    if (!mode) throw new Error(`no mode ${choice.mode}; modes: ${modes.map((item) => item.id).join(', ')}`);
    modes = [mode];
  } else if (!choice.all) modes = modes.slice(0, 1);
  const keys = botKeys(manifest.controlBindings);
  const controls = keys.length ? undefined : botControls(manifest.inputs);
  const turns = !keys.length && Object.values(manifest.inputs?.controls ?? {}).some((set) => set.landscape);
  const sideways = turns ? (botControls(manifest.inputs, true) ?? null) : undefined;
  if (controls)
    notes.push(`no controlBindings: the bot plays the on-screen controls (${controlNames(controls).join(', ')})`);
  if (sideways) notes.push(`on a sideways screen the bot plays ${controlNames(sideways).join(', ')}`);
  if (!controls && !sideways && !keys.length)
    notes.push('no controlBindings: the bot taps the board instead of pressing keys');
  const board = manifest.playArea === false ? false : controls || sideways ? ('optional' as const) : true;
  return { modes, keys, ...(controls ? { controls } : {}), ...(turns ? { sideways } : {}), board, notes };
}
