import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import type { GmTestHooks } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SKILL = join(ROOT, 'SKILL.md');
const SKILLS = resolve(ROOT, '..');

const sdkExports = {
  GmTestHooks: { probes: 1 } satisfies Pick<Record<keyof GmTestHooks, 1>, 'probes'>,
};

describe('gm-combat skill', () => {
  it('stays short, names only real gm commands and contracts, and links only files that exist', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(150);
    expect(text).toMatch(/^---\nname: gm-combat\ndescription: Load for /);
    expect(checkSkill(SKILL, { commands, sdkExports })).toEqual({ commands: [], sdk: [] });
    for (const match of text.matchAll(/\]\(([^)#]+\.md)\)/g)) expect(existsSync(resolve(ROOT, match[1]!))).toBe(true);
  }, 300_000);

  it('sends workers only to cards that gm docs pattern can serve', () => {
    const text = readFileSync(SKILL, 'utf8');
    /* gm docs pattern serves cards from every skill, so look across all of them. */
    const topics = new Set(
      readdirSync(SKILLS)
        .map((skill) => join(SKILLS, skill, 'references/cards'))
        .filter((cards) => existsSync(cards))
        .flatMap((cards) =>
          readdirSync(cards)
            .filter((name) => name.endsWith('.md'))
            .map((name) => join(cards, name)),
        )
        .map((file) => readFileSync(file, 'utf8').match(/^topic: ([a-z-]+)$/m)?.[1]),
    );
    const named = [...text.matchAll(/`gm docs pattern ([a-z-]+)`/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThanOrEqual(3);
    for (const topic of named) expect(topics).toContain(topic);
  });

  it('keeps feedback in gm-game-feel and cites the controller preferences by registry id', () => {
    const text = readFileSync(SKILL, 'utf8');
    expect(text).toContain('`gm-game-feel`');
    expect(text).not.toMatch(/maxHitStopMs|maxTrauma/);
    const ids = readdirSync(resolve(SKILLS, '../preferences'));
    for (const id of ['controller-layer', 'preserve-functional-controls']) {
      expect(ids).toContain(`${id}.json`);
      expect(text).toContain(`\`${id}\``);
    }
  });

  it('holds ordinary enemy wind-ups at or above reaction time plus phone latency', () => {
    const encounters = readFileSync(join(ROOT, 'references/encounters.md'), 'utf8');
    const row = encounters.match(/\| Ordinary melee \| (\d+)-(\d+) f/);
    expect(Number(row?.[1])).toBeGreaterThanOrEqual(28);
  });

  it('states the wind-up floor once: the skill links to encounters and the card starts at the same frame', () => {
    const encounters = readFileSync(join(ROOT, 'references/encounters.md'), 'utf8');
    const floor = encounters.match(/\| Ordinary melee \| (\d+)-/)?.[1];
    const card = readFileSync(join(ROOT, 'references/cards/attack-phases.md'), 'utf8');
    expect(card).toContain(`enemy wind-up: ${floor} and up`);
    expect(readFileSync(SKILL, 'utf8')).not.toMatch(/\d+ frames \(\d+ ms\)/);
  });
});
