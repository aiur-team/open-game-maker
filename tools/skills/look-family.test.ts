import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const skills = join(dirname(fileURLToPath(import.meta.url)), '../../skills');
const page = (path: string) => readFileSync(join(skills, path), 'utf8').replace(/\s+/g, ' ');
const text = (skill: string) => page(`${skill}/SKILL.md`);

/** An upstream project keeps its own name where a page credits it, and so does the folder of an example on the host. */
const SOURCES =
  /github\.com\/anthropics\/|Written from Anthropic's|sets\/examples\/gm-video\/|gm-scope-options was split/;
/** Old names that can only mean the skill or role; `cameras`, `level-design` or `build-order` are also plain words. */
const TELLING = /^(?:gm-|gamedev-craft-|role:|frontend-design$|ce-design-iterator$)/;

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
    expect(page('gm-image-mock/references/broker.md')).toContain('At most 4 for an image, 6 for a look');

    const snap = 'gm-pixel-art/references/plan-and-spec.md#from-a-generated-image-to-the-game-grid';
    expect(page('gm-pixel-art/references/plan-and-spec.md')).toContain('## From a generated image to the game grid');
    expect(page('gm-sprite/references/pixel-standards.md')).toContain(`../../${snap}`);
    expect(page('gm-sprite/references/pixel-standards.md')).toContain('## A pixel grid in the prompt');
    const character = page('gm-sprite/references/new-character.md');
    expect(character).not.toMatch(/sends at most/);
    expect(character).toContain(`../../${snap}`);
    expect(character).toContain('pixel-standards.md#a-pixel-grid-in-the-prompt');
    expect(character).toMatch(/Strips from an approved master\*\* \(steps 1-8\) \| by default/);

    expect(text('gm-sprite-forge')).toContain('**In this lane a generated 2D image is never the production sprite.**');
    expect(text('gm-design-loop')).toContain('Only the mock may be skipped');
    expect(text('gm-ui-hud')).toContain('/build-offline.md)) sets its environment)');
    expect(text('gm-glass')).toContain('/build-offline.md)) sets its environment');
    const lessons = page('gm-design-loop/references/lessons.md');
    expect(lessons).not.toContain('under 0.3');
    expect(lessons).toContain('../../gm-verify/verification-gates.md#matching-concept-art');
  });

  it('names no skill, role or vendored set that went, outside the alias table (#4687)', () => {
    const table = JSON.parse(readFileSync(join(skills, 'gm-core/references/aliases.json'), 'utf8')) as {
      aliases: Record<string, { skill: string; page?: string }>;
      labels: Record<string, string>;
    };
    const old = [...Object.keys(table.aliases), ...Object.keys(table.labels)].filter((name) => TELLING.test(name));
    expect(old.length).toBeGreaterThanOrEqual(10);
    for (const name of Object.keys(table.aliases)) expect(existsSync(join(skills, name)), name).toBe(false);
    const links = join(skills, '../.claude/skills');
    for (const name of readdirSync(links)) expect(existsSync(join(links, name)), `.claude/skills/${name}`).toBe(true);
    for (const { skill, page: file } of Object.values(table.aliases))
      expect(existsSync(join(skills, skill, file ?? 'SKILL.md')), `${skill}/${file}`).toBe(true);

    const gone = new RegExp(`(?<![\\w-])(?:${old.join('|')})(?![\\w-])`);
    const files = (dir: string): string[] =>
      readdirSync(join(skills, dir), { withFileTypes: true }).flatMap((entry) => {
        if (entry.isDirectory()) return /^(?:node_modules|dist)$/.test(entry.name) ? [] : files(join(dir, entry.name));
        return entry.isFile() ? [join(dir, entry.name)] : [];
      });
    const hits = files('')
      .filter((file) => /\.(?:md|json|ts|py|liquid)$/.test(file))
      .filter((file) => file !== 'gm-core/references/aliases.json')
      /* Its text is in external-resources.md too, where an entry stands on one line with the link that SOURCES reads. */
      .filter((file) => file !== 'gm-core/references/resources.json')
      .flatMap((file) => {
        const body = readFileSync(join(skills, file), 'utf8');
        if (!old.some((name) => body.includes(name))) return [];
        return body
          .split('\n')
          .flatMap((line, index) => (gone.test(line) && !SOURCES.test(line) ? [`${file}:${index + 1}`] : []));
      });
    expect(hits).toEqual([]);
  });
});
