import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const skills = join(dirname(fileURLToPath(import.meta.url)), '../../skills');
const page = (path: string) => readFileSync(join(skills, path), 'utf8').replace(/\s+/g, ' ');
const text = (skill: string) => page(`${skill}/SKILL.md`);

describe('look-family skills', () => {
  it('no gm skill or role row sends a worker to route_media.py or a media route other than the broker', () => {
    const files = readdirSync(skills)
      .filter((name) => name.startsWith('gm-') && existsSync(join(skills, name, 'SKILL.md')))
      .map((name) => join(name, 'SKILL.md'))
      .concat('gm-core/references/roles.md');
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const prose = readFileSync(join(skills, file), 'utf8').replace(/\s+/g, ' ');
      for (const m of prose.matchAll(/(\S+ \S+ )?`?--route[ =]`?([\w-]+)/g))
        if (!['broker', 'mock-broker'].includes(m[2]!)) expect(m[1], `${file}: --route ${m[2]}`).toMatch(/\bnever\b/i);
      for (const clause of prose.split(/[.;:] /))
        if (/route_media\.py|master_still\.py (generate|edit)/.test(clause)) expect(clause, file).toMatch(/\bnever\b/i);
    }
    expect(readFileSync(join(skills, 'vendor/sprite-forge/generate2dsprite/SKILL.md'), 'utf8')).not.toContain(
      'codex-cli',
    );
  });

  it('settles each look-family concept in its owner skill (#4687)', () => {
    const reference = /broker sends at most (\d+)/;
    expect(text('gm-image-mock').match(reference)?.[1]).toBe('4');
    expect(text('gm-design-pixelart')).not.toMatch(/sends at most/);
    expect(page('gm-image-mock/references/broker.md')).toContain('At most 4 for an image, 6 for a look');

    const snap = '../gm-pixel-art/references/plan-and-spec.md#from-a-generated-image-to-the-game-grid';
    expect(page('gm-pixel-art/references/plan-and-spec.md')).toContain('## From a generated image to the game grid');
    expect(text('gm-design-pixel-sprite')).toContain(snap);
    expect(page('gm-sprite-animation/references/pixel-standards.md')).toContain(`../${snap}`);
    expect(page('gm-sprite-animation/references/pixel-standards.md')).toContain('## A pixel grid in the prompt');
    for (const skill of ['gm-design-pixelart', 'gm-design-pixel-sprite'])
      expect(text(skill), skill).toContain('pixel-standards.md#a-pixel-grid-in-the-prompt');

    expect(text('gm-sprite-forge')).toContain('**In this lane a generated 2D image is never the production sprite.**');
    expect(text('gm-design-loop')).toContain('Only the mock may be skipped');
    expect(text('gm-ui-hud')).toContain('/build-offline.md)) sets its environment)');
    expect(text('gm-glass')).toContain('/build-offline.md)) sets its environment');
    const lessons = page('gm-design-loop/references/lessons.md');
    expect(lessons).not.toContain('under 0.3');
    expect(lessons).toContain('../../gm-verify/verification-gates.md#matching-concept-art');
  });
});
