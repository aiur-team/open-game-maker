import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type * as core from '@gm/sdk/core';
import type * as hd2d from '@gm/sdk/hd2d';
import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import { describe, expect, it } from 'vitest';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SKILL = join(ROOT, 'SKILL.md');

/* SDK names are typed against their modules so a rename fails typecheck; InstancedMesh and BatchedMesh (three.js) and
   BitmapText and Text (Phaser) are engine names, not SDK. */
const sdkExports = {
  ...({ FixedClock: 1, STEP_MS: 1 } satisfies Pick<Record<keyof typeof core, 1>, 'FixedClock' | 'STEP_MS'>),
  ...({ DEFAULT_FRAME_BUDGET: 1 } satisfies Pick<Record<keyof typeof hd2d, 1>, 'DEFAULT_FRAME_BUDGET'>),
  InstancedMesh: 1,
  BatchedMesh: 1,
  BitmapText: 1,
  Text: 1,
};

describe('gm-performance skill', () => {
  it('stays short, names only real gm commands and SDK exports, and links only files that exist', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(150);
    expect(text).toMatch(/^---\nname: gm-performance\ndescription: Load when /);
    expect(checkSkill(SKILL, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
    for (const match of text.matchAll(/\]\(([^)#]+\.md)(#[^)]*)?\)/g))
      expect(existsSync(resolve(ROOT, match[1]!))).toBe(true);
  }, 300_000);

  it('states the catch-up cap of the SDK loop, offline and online', () => {
    const page = readFileSync(join(ROOT, 'references/loop-pool-warmup.md'), 'utf8');
    const clock = readFileSync(resolve(ROOT, '../../packages/sdk/src/core/clock.ts'), 'utf8');
    expect(page).toContain('at most three steps');
    expect(page).toContain(`${clock.match(/MAX_ONLINE_FRAME_MS = (\d+)/)![1]} ms`);
  });
});
