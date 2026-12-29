import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const skills = join(dirname(fileURLToPath(import.meta.url)), '../../skills');
const text = (skill: string) => readFileSync(join(skills, skill, 'SKILL.md'), 'utf8').replace(/\s+/g, ' ');

/*
 * The vendored Sprite Forge and video-to-game texts route generation through paid providers (fal, provider keys,
 * `--route auto`). A worker reads the gm skill that names a tool, so Kevin's standing policy has to live there:
 * no fal, no provider key, no spending, images only through the broker, rights-checked pack references, the creator's own clip.
 */
describe('gm wrappers of the vendored tool sets', () => {
  it('gm-asset-variants names Sprite Forge and sends every image through the broker, keyless and rights-checked', () => {
    const variants = text('gm-asset-variants');

    for (const tool of ['generate2dsprite', 'codeart2d']) {
      expect(variants).toContain(`\`${tool}\``);
      expect(existsSync(join(skills, 'vendor/sprite-forge', tool, 'SKILL.md')), tool).toBe(true);
    }
    expect(existsSync(join(skills, 'vendor/sprite-forge/generate2dsprite/scripts/palette_tool.py'))).toBe(true);
    /* Newest creator rule wins (Kevin 2026-11-10 generation authorised; 2026-11-24 broker rights check): images come
       only through the broker, which checks references and rights; nothing generates video or spends. */
    /* One home for the generation rules (skill consolidation 2026-12-08): gm-image-mock owns them and
       gm-asset-variants points there, so the two can never disagree. */
    expect(variants).toContain(
      'are owned by `gm-image-mock` (Generation); they win over the vendored Sprite Forge text',
    );
    const mock = text('gm-image-mock');
    expect(mock).toContain('any installed generation skill may run without asking');
    expect(mock).toContain('Never add or ask for a provider key (it counts as consent to spend)');
    expect(mock).toContain(
      '**Paid packs leave the host only as broker references** whose rights include `style-reference`',
    );
    expect(variants).toContain('never `master_still.py generate|edit`. Video is never generated');
    expect(variants).toContain("a configured key is the owner's consent");
  });

  it('the generating Sprite Forge skill points a worker who opens it directly at those rules', () => {
    for (const tool of ['generate2dsprite']) {
      const body = readFileSync(join(skills, 'vendor/sprite-forge', tool, 'SKILL.md'), 'utf8').split('\n---\n')[1]!;
      expect(body.trimStart().replace(/\s+/g, ' '), tool).toMatch(
        /^> Game Maker: before generating anything, follow the Sprite Forge rules in `\.claude\/skills\/gm-asset-variants\/SKILL\.md` > \(images only through gm-image-mock's `request-mock\.py`, no provider key, no ask needed\); they win over this text\./,
      );
    }
  });

  it('gm-image-mock runs only the local video-to-game tools on a clip the creator supplies', () => {
    const mock = text('gm-image-mock');

    for (const script of ['study_video.py', 'side_by_side.py', 'best_window.py']) {
      expect(mock).toContain(script);
      expect(existsSync(join(skills, 'vendor/video-to-game/scripts', script)), script).toBe(true);
    }
    expect(mock).toContain('the creator supplies the clip; never generate, download or ask a model for one');
    expect(mock).toContain('**No keys, no spend, no fal for workers.**');
    expect(mock).toContain("Upstream's fal generation is not vendored");
  });

  it('gm-ui-hud names impeccable per step and keeps it behind the approved targets and prototype palette', () => {
    const hud = text('gm-ui-hud');

    for (const step of ['craft-floor.md', '`detect`', '`critique`', '`polish`']) expect(hud).toContain(step);
    expect(existsSync(join(skills, 'vendor/impeccable/impeccable/reference/craft-floor.md'))).toBe(true);
    expect(hud).toContain("The game's approved targets");
    expect(hud).toContain("the app's prototype palette tokens win over its suggestions");
  });

  it('roles recommend Sprite Forge and video-to-game on the roles the ticket names', () => {
    const roles = readFileSync(join(skills, 'gm-core/references/roles.md'), 'utf8');
    const section = (role: string) => {
      const start = roles.indexOf(`### ${role}\n`);
      expect(start, role).toBeGreaterThanOrEqual(0);
      const next = roles.indexOf('\n### ', start + 1);
      return roles.slice(start, next === -1 ? undefined : next);
    };
    const expected: Record<string, string[]> = {
      'role:assets': ['sprite-forge/generate2dsprite/SKILL.md'],
      'role:concept': ['video-to-game/references/study-the-video.md'],
      'role:game-design': ['video-to-game/references/study-the-video.md'],
      'role:sprite': ['sprite-forge/generate2dsprite/SKILL.md'],
    };
    for (const [role, paths] of Object.entries(expected)) {
      for (const path of paths) {
        expect(section(role), role).toContain(`\`vendor/${path}\``);
        expect(existsSync(join(skills, 'vendor', path)), path).toBe(true);
      }
    }
    expect(roles.replace(/\s+/g, ' ')).toContain(
      'generation needs no ask, images go only through the broker (`gm-image-mock`), pack references only when their rights include `style-reference`, no provider key',
    );
  });
});
