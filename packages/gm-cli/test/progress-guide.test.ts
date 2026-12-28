import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const skill = (path: string) => readFileSync(join(import.meta.dirname, '../../../skills/gm-core', path), 'utf8');

// #3934: the skill every task agent loads says when to report and how to estimate.
it('tells task agents to report, and how to estimate', () => {
  expect(skill('SKILL.md')).toContain('](references/progress.md)');
  expect(skill('SKILL.md')).toContain('gm work progress');
  const guide = skill('references/progress.md');
  for (const rule of [
    'At the start, after each clear step, and at the latest every 10 minutes',
    'between turns',
    'steps left until the change is live, not the time you spent',
    '| Written but untested | 50 |',
    '| In review | 80 |',
    '| Live | 100, and only then |',
    'lower number and say why',
    'gm work progress --missing',
  ])
    expect(guide).toContain(rule);
});
