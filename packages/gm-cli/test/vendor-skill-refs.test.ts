import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SKILLS = fileURLToPath(new URL('../../../skills/', import.meta.url));
const read = (path: string) => readFileSync(join(SKILLS, path), 'utf8');
// Workers only open a manual or vendored skill the prompt names exactly; a bare `vendor/threejs` was loaded almost
// never (#658).
const exactRefs = (text: string) =>
  [
    ...text.matchAll(
      /`(?:\.claude\/skills\/)?(vendor\/[a-z-]+\/[a-z0-9-]+\/SKILL\.md|gm-(?:phaser|three)\/references\/[a-z0-9-]+\.md)`/gu,
    ),
  ].map((m) => m[1]!);
const bareRefs = (text: string) =>
  [...text.matchAll(/`(?:\.claude\/skills\/)?(vendor\/[a-z0-9/-]+)`/gu)].map((m) => m[1]!);

function roleSection(roles: string, role: string): string {
  const start = roles.indexOf(`### ${role}\n`);
  expect(start, role).toBeGreaterThanOrEqual(0);
  const next = roles.indexOf('\n### ', start + 1);
  return roles.slice(start, next === -1 ? undefined : next);
}

describe('recommended manuals and vendored skills', () => {
  it('gives each role the exact vendored skills it needs, and every path exists', () => {
    const roles = read('gm-core/references/roles.md');
    const expected: Record<string, string[]> = {
      'role:3d': [
        'gm-three/references/lighting.md',
        'gm-three/references/materials.md',
        'gm-three/references/textures.md',
        'gm-three/references/postprocessing.md',
        'gm-three/references/performance.md',
        'gm-three/references/scene-setup.md',
        'gm-three/references/materials-lighting.md',
        'vendor/gamedev/camera-systems/SKILL.md',
      ],
      'role:visual': [
        'vendor/gamedev/game-ui-ux/SKILL.md',
        'gm-three/references/postprocessing.md',
        'gm-phaser/references/scale-and-responsive.md',
      ],
      'role:gameplay': [
        'vendor/gamedev/game-feel/SKILL.md',
        'vendor/gamedev/input-systems/SKILL.md',
        'gm-phaser/references/input-keyboard-mouse-touch.md',
      ],
      'role:audio': ['vendor/gamedev/audio-design/SKILL.md', 'gm-phaser/references/audio-and-sound.md'],
      'role:game-design': [
        'vendor/gamedev/prototype-fast/SKILL.md',
        'vendor/gamedev/level-design/SKILL.md',
        'vendor/gamedev-craft/gamedev-craft-vertical-slice/SKILL.md',
      ],
      'role:qa': [
        'vendor/gamedev-craft/gamedev-craft-shipping/SKILL.md',
        'vendor/gamedev-craft/gamedev-craft-vertical-slice/SKILL.md',
      ],
      'role:combat': [
        'vendor/gamedev/game-feel/SKILL.md',
        'vendor/gamedev/physics-tuning/SKILL.md',
        'gm-phaser/references/physics-arcade.md',
      ],
      'role:progression': ['vendor/gamedev/save-systems/SKILL.md', 'vendor/gamedev/procedural-gen/SKILL.md'],
      'role:setting': ['vendor/gamedev/level-design/SKILL.md', 'gm-phaser/references/tilemaps.md'],
      'role:ui': ['vendor/gamedev/game-ui-ux/SKILL.md', 'vendor/gamedev/input-systems/SKILL.md'],
      'role:vfx': ['gm-three/references/performance.md', 'gm-phaser/references/particles.md'],
    };
    for (const [role, skills] of Object.entries(expected)) {
      const refs = exactRefs(roleSection(roles, role));
      expect(refs, role).toEqual(expect.arrayContaining(skills));
    }
    for (const ref of exactRefs(roles)) expect(existsSync(join(SKILLS, ref)), ref).toBe(true);
    expect(roles).not.toMatch(/vendor\/(?:phaser|threejs|gamedev\/(?:phaser|threejs)-)/u);
    expect(read('gm-core/SKILL.md')).toContain('`.claude/skills/gm-core/references/roles.md`');
  });

  /* `skills/` links some vendored skills at the top level; a game has them under `vendor/` only. */
  it('reaches a vendored skill by a path that a game has too', () => {
    const vendored = readdirSync(SKILLS).filter((name) => lstatSync(join(SKILLS, name)).isSymbolicLink());
    expect(vendored).toContain('research-spike');
    const pages = readdirSync(SKILLS)
      .filter((name) => name.startsWith('gm-'))
      .flatMap((name) => [name, `${name}/references`])
      .filter((folder) => existsSync(join(SKILLS, folder)))
      .flatMap((folder) => readdirSync(join(SKILLS, folder)).map((name) => `${folder}/${name}`))
      .filter((path) => path.endsWith('.md'));
    const wrong = pages.flatMap((path) =>
      vendored.filter((name) => read(path).includes(`../${name}/`)).map((name) => `${path}: ../${name}/`),
    );
    expect(wrong).toEqual([]);
  });

  it('has gm-3d, gm-ui-hud, gm-verify and gm-set-kaykit name exact, existing vendored skills', () => {
    const named: Record<string, string> = {
      'gm-3d': 'gm-three/references/lighting.md',
      'gm-ui-hud': 'vendor/gamedev/game-ui-ux/SKILL.md',
      'gm-verify': 'gm-three/references/materials-lighting.md',
      'gm-set-kaykit': 'gm-three/references/gltf-loading.md',
    };
    for (const [name, ref] of Object.entries(named)) {
      const text = read(`${name}/SKILL.md`);
      expect(exactRefs(text), name).toContain(ref);
      for (const exact of exactRefs(text)) expect(existsSync(join(SKILLS, exact)), `${name}: ${exact}`).toBe(true);
      expect(bareRefs(text), `${name} names a vendor set or skill without its SKILL.md`).toEqual([]);
    }
  });
});
