import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readRoles, skillsConfig } from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';

const SKILLS = fileURLToPath(new URL('../../../skills/', import.meta.url));
const INDEX = '../gm-core/SKILL.md#load-when';
const TOOLS = '../gm-core/SKILL.md#other-tools';

/* Kevin 2026-12-02: every skill and every auto-loaded skill set must "also bring along and point to the other skills
   and tools we've accumulated". gm-core's Load when… table is the one index and its Other tools section the one tool
   list; a skill without the links, or a preload without gm-core, leaves a worker blind to the rest of the kit. */
describe('the skill index reaches every worker', () => {
  const gmCore = readFileSync(join(SKILLS, 'gm-core/SKILL.md'), 'utf8');
  const skills = readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('gm-') && entry.name !== 'gm-core')
    .map((entry) => entry.name);

  it('gm-core holds the index and the tool list the links point at', () => {
    expect(gmCore).toMatch(/^## Load when…$/mu);
    expect(gmCore).toMatch(/^## Other tools$/mu);
  });

  it('links every gm-* skill to the index and the tool list', () => {
    expect(skills.length).toBeGreaterThan(30);
    const missing = skills.filter((name) => {
      const text = readFileSync(join(SKILLS, name, 'SKILL.md'), 'utf8');
      return !text.includes(INDEX) || !text.includes(TOOLS);
    });
    expect(missing).toEqual([]);
  });

  it('lists every gm-* skill in the index', () => {
    const index = gmCore.slice(gmCore.indexOf('## Load when…'));
    const unlisted = skills.filter((name) => !name.startsWith('gm-set-') && !index.includes(`| ${name} |`));
    expect(unlisted).toEqual([]);
  });

  it('preloads gm-core with every role and game label', () => {
    const config = skillsConfig(readRoles(SKILLS), [{ slug: 'blobs', set: 'kaykit' }, { slug: 'no-set' }]);
    const labels = Object.keys(config.by_label).filter((label) => /^(role|game):/u.test(label));
    expect(labels.length).toBeGreaterThan(10);
    const withoutCore = labels.filter((label) => !config.by_label[label]!.includes('gm-core'));
    expect(withoutCore).toEqual([]);
  });
});
