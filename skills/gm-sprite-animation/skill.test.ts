import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type * as phaser from '@gm/sdk/phaser';
import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import { describe, expect, it } from 'vitest';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SKILL = join(ROOT, 'SKILL.md');

/* Typed against @gm/sdk/phaser so a rename fails typecheck. `update(ticks)` follows the `@gm/sdk/phaser` span, so the
   checker reads it as phaser.update: it is the SpriteActor method. */
const sdkExports = {
  ...({ SpriteActor: 1 } satisfies Pick<Record<keyof typeof phaser, 1>, 'SpriteActor'>),
  phaser: { update: 1 } satisfies Pick<Record<keyof phaser.SpriteActor, 1>, 'update'>,
};

describe('gm-sprite-animation skill', () => {
  it('stays short, names only real gm commands and SDK exports, and links only files that exist', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(150);
    expect(text).toMatch(/^---\nname: gm-sprite-animation\ndescription: Load for /);
    expect(checkSkill(SKILL, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
    for (const match of text.matchAll(/\]\(([^)#]+\.md)(#[^)]*)?\)/g))
      expect(existsSync(resolve(ROOT, match[1]!))).toBe(true);
  }, 300_000);
});
