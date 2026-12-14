import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type * as fx from '@gm/sdk/fx';
import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import { describe, expect, it } from 'vitest';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SKILL = join(ROOT, 'SKILL.md');

/* Typed against @gm/sdk/fx so a rename fails typecheck. `reserve(n)` and `build()` follow the `@gm/sdk/fx` span, so
   the checker reads them as fx.*: they are Fx3d methods. ParticleEmitter (Phaser) and NearestFilter (three.js) are
   engine names, not SDK. */
const sdkExports = {
  ...({ Fx3d: 1 } satisfies Pick<Record<keyof typeof fx, 1>, 'Fx3d'>),
  fx: { reserve: 1, build: 1 } satisfies Pick<Record<keyof fx.Fx3d, 1>, 'reserve' | 'build'>,
  ParticleEmitter: 1,
  NearestFilter: 1,
};

describe('gm-vfx skill', () => {
  it('stays short, names only real gm commands and SDK exports, and links only files that exist', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(150);
    expect(text).toMatch(/^---\nname: gm-vfx\ndescription: Load when /);
    expect(checkSkill(SKILL, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
    for (const match of text.matchAll(/\]\(([^)#]+\.md)(#[^)]*)?\)/g))
      expect(existsSync(resolve(ROOT, match[1]!))).toBe(true);
  }, 300_000);
});
