import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const read = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../${name}/SKILL.md`, import.meta.url)), 'utf8').replace(/[ \n]+/g, ' ');

/* 2026-12-08 consolidation (Kevin: "the new game agent has the new game skill, the editor agent has the editor skill"):
   gm-scope-options was split. The scope job still maps this name, so it must stay a short redirect
   that sends each kind of agent to the skill now owning its rules, and those rules must exist there. */
describe('gm-scope-options redirect', () => {
  it('points each job at its owner and holds no rules of its own', () => {
    const text = read('gm-scope-options');
    const raw = readFileSync(fileURLToPath(new URL('./SKILL.md', import.meta.url)), 'utf8');
    expect(raw.trimEnd().split('\n').length).toBeLessThanOrEqual(20);
    for (const owner of ['../gm-new-game/SKILL.md', '../gm-editor/SKILL.md', '../gm-new-game/references/planning.md'])
      expect(text).toContain(owner);
    expect(text).not.toContain('--blocking');
  });

  it('keeps the split rules in their new owners', () => {
    const newGame = read('gm-new-game');
    expect(newGame).toContain('about ten clearly different takes');
    expect(newGame).toContain('fewer than three concrete game nouns');
    expect(newGame).toContain('gm scope done --file .gm/scope/<session-id>.json');
    expect(newGame).not.toContain('--blocking');
    const editor = read('gm-editor');
    expect(editor).toContain('`gm.lock.json`');
    expect(editor).toContain('at most three Commands');
    expect(editor).toContain('## Acceptance');
    expect(editor).toContain('observable keep and kill criteria');
    const plan = readFileSync(fileURLToPath(new URL('../gm-new-game/references/planning.md', import.meta.url)), 'utf8');
    expect(plan).toContain('`lane:creative phase:mock`');
    expect(plan).toContain('`lane:clone`');
    expect(read('gm-core')).toContain("defaults I'd reach for");
  });
});
