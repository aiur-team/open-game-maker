import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import { describe, expect, it } from 'vitest';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SKILL = join(ROOT, 'SKILL.md');

describe('gm-image-mock skill', () => {
  it('stays short, names only real gm commands, and links only files that exist', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(150);
    expect(text).toMatch(/^---\nname: gm-image-mock\ndescription: Load whenever /);
    expect(checkSkill(SKILL, { commands, sdkExports: {} })).toEqual({ commands: [], sdk: [] });
    for (const match of text.matchAll(/\]\(([^)#]+\.md)(#[^)]*)?\)/g))
      expect(existsSync(resolve(ROOT, match[1]!))).toBe(true);
  }, 300_000);
});
