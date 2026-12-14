import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/* The placement rule moved from gm-core to the New Game planning reference (skill consolidation, 2026-12-08). */
const PLAN = readFileSync(fileURLToPath(new URL('../gm-new-game/references/planning.md', import.meta.url)), 'utf8');
const TEMPLATE = readFileSync(
  fileURLToPath(new URL('../../packages/game-repo-template/templates/skills/gm-core/SKILL.md', import.meta.url)),
  'utf8',
);

describe('intake placement guidance', () => {
  it('keeps the installed skill and generated game skill on Aiur Run/intake without OGM scheduling', () => {
    for (const skill of [PLAN, TEMPLATE]) {
      const guidance = skill.toLowerCase();
      expect(guidance).toMatch(/aiur('s)? run\/intake workflow/);
      expect(guidance).toMatch(/ogm does not (schedule work itself|run a scheduler)/);
      expect(guidance).toContain('effort share');
      expect(guidance).toMatch(/compact (current-priorities view|view of current priorities)/);
      expect(guidance).toContain('never ask kevin for per-machine percentages');
      expect(guidance).toContain('nuc asset library');
      expect(guidance).toContain('visual options');
      expect(guidance).toContain('substantial rework');
    }
  });
});
