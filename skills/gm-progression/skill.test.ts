import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { COMMANDS_DIR, checkSkill, loadCommands } from '@ogm/gm-cli';
import { describe, expect, it } from 'vitest';

const ROOT = dirname(fileURLToPath(import.meta.url));
const SKILL = join(ROOT, 'SKILL.md');
const SKILLS = resolve(ROOT, '..');

function cardTopics(): Set<string | undefined> {
  /* gm docs pattern serves cards from every skill, so look across all of them. */
  return new Set(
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
}

describe('gm-progression skill', () => {
  it('stays short, names only real gm commands, and links only files that exist', async () => {
    const text = readFileSync(SKILL, 'utf8');
    const commands = new Set((await loadCommands(COMMANDS_DIR)).keys());
    expect(text.trimEnd().split('\n').length).toBeLessThanOrEqual(150);
    expect(text).toMatch(/^---\nname: gm-progression\ndescription: Load for /);
    expect(checkSkill(SKILL, { commands, sdkExports: {} })).toEqual({ commands: [], sdk: [] });
    for (const match of text.matchAll(/\]\(([^)#]+\.md)(#[^)]*)?\)/g))
      expect(existsSync(resolve(ROOT, match[1]!))).toBe(true);
  }, 300_000);

  it('sends workers only to cards that gm docs pattern can serve', () => {
    const text = readFileSync(SKILL, 'utf8');
    const table = text.slice(text.indexOf('| Beat need | Card |'), text.indexOf('## 3.'));
    const named = [...table.matchAll(/\| `([a-z-]+)`/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThanOrEqual(5);
    const topics = cardTopics();
    for (const topic of named) expect(topics).toContain(topic);
  });

  it('cites the creator preferences it relies on by registry id', () => {
    const text = readFileSync(SKILL, 'utf8');
    const ids = readdirSync(resolve(SKILLS, '../preferences'));
    for (const id of ['controller-layer', 'preserve-functional-controls', 'review-option-count']) {
      expect(ids).toContain(`${id}.json`);
      expect(text).toContain(`\`${id}\``);
    }
  });

  it('leaves hit feedback and combat numbers to the skills that own them', () => {
    const text = readFileSync(SKILL, 'utf8');
    for (const owner of ['`gm-game-feel`', '`gm-combat`', '`gm-playtest`', '`gm-qa`']) expect(text).toContain(owner);
    expect(text).not.toMatch(/maxHitStopMs|maxTrauma|hurtbox \d|wind-up \d/i);
  });

  it('owns the health-bias numbers and sends the low-health screen to its owner', () => {
    const difficulty = readFileSync(join(ROOT, 'references/difficulty.md'), 'utf8');
    expect(difficulty).not.toMatch(/numbers live\s+in `gm-combat`/);
    expect(difficulty).toContain('gm docs pattern last-stand-grace');
    const row = readFileSync(join(ROOT, 'references/pacing.md'), 'utf8').match(/^\| low health .*$/m)?.[0];
    expect(row).toContain('`gm-ui-hud`');
    expect(row).not.toContain('`gm-game-feel`');
  });
});
