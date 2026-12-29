import { readCapabilities, readRoles, routeAsk, routeLabels, skillPack, skillsConfig } from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';

import { createFeatureRoleRouter } from '../../src/intake/feature-role-routing.js';

const pack = skillPack();
const route = createFeatureRoleRouter(pack);

function phaseBudgetFixture() {
  const sizes = new Map([
    ['gm-map-inspiration/SKILL.md', 130 * 1024],
    ['gm-design-mock/SKILL.md', 20 * 1024],
    ['gm-design-prototype/SKILL.md', 20 * 1024],
  ]);
  const sizedPack = {
    ...pack,
    files: pack.files.map((file) =>
      file.path.endsWith('/SKILL.md') ? { ...file, content: 'x'.repeat(sizes.get(file.path) ?? 1) } : file,
    ),
  };
  const config = skillsConfig(readRoles());
  const instructionBytes = new Map(
    sizedPack.discovery.map(({ name, target }) => [name, sizes.get(`${target}/SKILL.md`) ?? 1]),
  );
  const bytesFor = (labels: string[]) =>
    [...new Set(labels.flatMap((label) => config.by_label[label]!))].reduce(
      (total, skill) => total + instructionBytes.get(skill)!,
      0,
    );
  return { sizedPack, config, bytesFor };
}

it('keeps progression, concept and vfx roles when their skills fit together', () => {
  const roles = ['role:progression', 'role:concept', 'role:vfx'];
  expect(route('Build the feature', [], roles)).toEqual(roles);
});

it('selects UI skills for inventory screens and app components', () => {
  expect(route('Add an inventory screen', [], [])).toEqual(['role:ui']);
  expect(route('Improve the feature', ['Update the app component'], [])).toEqual(['role:ui']);
});

describe('feature role routing', () => {
  it('selects roles for the title and acceptance criteria together', () => {
    expect(route('Adjust attack timing', ['Add a pause menu'], [])).toEqual(['role:ui', 'role:combat']);
    expect(route('Add sound to the settings sheet', [], [])).toEqual(['role:ui', 'role:audio']);
  });

  it('only considers explicit mapped roles when a plan supplies them', () => {
    expect(
      route('Add a pause menu', ['Play music'], ['role:combat', 'role:combat', 'role:unknown', 'gm-core']),
    ).toEqual(['role:combat']);
  });

  it('routes using the capability and role tables from the supplied skill pack', () => {
    const supplied = {
      ...pack,
      files: pack.files.map((file) => {
        if (file.path === 'gm-core/references/roles.md') {
          return { ...file, content: `${file.content}\n| \`role:fixture\` | fixture work | gm-core |\n` };
        }
        if (file.path === 'gm-core/references/capabilities.json') {
          return {
            ...file,
            content: JSON.stringify({
              v: 1,
              kinds: [{ kind: 'fixture', labels: ['role:fixture'], match: ['inventory screen'] }],
            }),
          };
        }
        return file;
      }),
    };

    expect(createFeatureRoleRouter(supplied)('Add an inventory screen', [], [])).toEqual(['role:fixture']);
  });

  it('retains gameplay and sprite roles when they fit every fidelity phase individually', () => {
    const { sizedPack, config, bytesFor } = phaseBudgetFixture();
    const labels = ['role:sprite', 'role:gameplay'];
    const phases = ['phase:mock', 'phase:prototype', 'phase:build', 'phase:polish'];

    for (const phase of phases) expect(bytesFor([...labels, phase])).toBeLessThanOrEqual(config.preload_max_bytes);
    expect(bytesFor([...labels, ...phases])).toBeGreaterThan(config.preload_max_bytes);
    expect(createFeatureRoleRouter(sizedPack)('Improve movement and update the sprite sheet', [], [])).toEqual(labels);
  });

  it('reserves room for set skills only when the daemon may preload them', () => {
    const title = 'Add a pause menu, smooth movement, and adjust attack timing';
    const sizes = new Map([
      ['gm-map-inspiration/SKILL.md', 130 * 1024],
      ['gm-set-kaykit/SKILL.md', 40 * 1024],
    ]);
    const sizedPack = {
      ...pack,
      files: pack.files.map((file) =>
        file.path.endsWith('/SKILL.md') ? { ...file, content: 'x'.repeat(sizes.get(file.path) ?? 1) } : file,
      ),
    };
    const sizedRoute = createFeatureRoleRouter(sizedPack);

    expect(sizedRoute(title, [], [])).toEqual(['role:ui', 'role:combat', 'role:gameplay']);
    expect(sizedRoute(title, [], [], true)).toEqual(['role:ui', 'role:combat']);
  });

  it('keeps the UI role when the full candidate set exceeds the real preload budget', () => {
    const title = 'Tune attack damage, enemies, bosses, sword, shield and hit feedback';
    const criteria = [
      'Build the HUD from the approved design export',
      'Add sound, particles, sprite sheets, mesh, dungeon lighting, movement, unlocks and multiplayer',
      'Add playtests, asset variants and visual polish to that concept',
    ];
    const roles = readRoles();
    const config = skillsConfig(roles);
    const available = new Set(roles.map(({ label }) => label));
    const all = routeLabels(routeAsk([title, ...criteria].join('\n'), readCapabilities())).filter((label) =>
      available.has(label),
    );
    const selected = route(title, criteria, []);
    const files = new Map(pack.files.map(({ path, content }) => [path, content]));
    const sizes = new Map(
      pack.discovery.map(({ name, target }) => [name, Buffer.byteLength(files.get(`${target}/SKILL.md`)!)]),
    );
    const preloadBytes = (labels: string[]) =>
      Math.max(
        ...['phase:mock', 'phase:prototype', 'phase:build', 'phase:polish'].map((phase) => {
          const skills = new Set([phase, ...labels].flatMap((label) => config.by_label[label]!));
          return [...skills].reduce((total, skill) => total + sizes.get(skill)!, 0);
        }),
      );

    expect(all[0]).toBe('role:combat');
    expect(preloadBytes(all)).toBeGreaterThan(config.preload_max_bytes);
    expect(selected[0]).toBe('role:ui');
    expect(all).toEqual(expect.arrayContaining(selected));
    expect(preloadBytes(selected)).toBeLessThanOrEqual(config.preload_max_bytes);
  });
});

describe('labels that went (#4687)', () => {
  it('reads an old label as the one it leads to, and gives the area when no role fits', () => {
    expect(route('Rebuild the menu', [], ['role:design', 'role:ui'])).toEqual(['role:ui']);
    expect(route('Rebuild the cave', [], ['role:visual'])).toEqual(['area:look']);
    expect(route('A warmer palette', [], [])).toEqual(['area:look']);
  });
});
