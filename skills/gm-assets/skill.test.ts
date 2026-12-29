import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { defineFeature, FixedClock } from '@gm/sdk/core';
import { COMMANDS_DIR, loadCommands } from '@ogm/gm-cli';
import { describe, expect, it } from 'vitest';

const SKILLS = dirname(dirname(fileURLToPath(import.meta.url)));
const adapterPage = 'gm-assets/references/pack-adapter.md';
const setSkills = ['gm-set-smallscaleint/SKILL.md', 'gm-set-kaykit/SKILL.md', 'gm-set-limezu-modern/SKILL.md'];
const commandNames = ['assets info', 'assets search', 'assets sheet', 'docs pattern', 'new', 'skills sync'] as const;

function page(path: string): string {
  return readFileSync(join(SKILLS, path), 'utf8');
}

function missingCommands(text: string, commands: readonly string[]): string[] {
  return commands.filter((command) => !text.includes(`gm ${command}`));
}

describe('pack layer skills', () => {
  it('stay short and name only registered gm commands', async () => {
    const registry = await loadCommands(COMMANDS_DIR);
    const text = [adapterPage, ...setSkills].map(page).join('\n');

    for (const path of [adapterPage, ...setSkills])
      expect(page(path).trimEnd().split('\n').length).toBeLessThanOrEqual(60);
    for (const command of commandNames) expect(registry.has(command)).toBe(true);
    expect(missingCommands(text, commandNames)).toEqual([]);
    const commandFixture = commandNames.map((command) => `gm ${command}`).join('\n');
    expect(missingCommands(commandFixture.replace('gm assets info', 'gm assets inspect'), commandNames)).toContain(
      'assets info',
    );
  }, 300_000);

  it('keeps named SDK identifiers live', () => {
    expect(typeof FixedClock).toBe('function');
    expect(typeof defineFeature).toBe('function');
    expect(page(adapterPage)).toContain('`FixedClock`');
    expect(page(adapterPage)).toContain('`defineFeature`');
  });
});
