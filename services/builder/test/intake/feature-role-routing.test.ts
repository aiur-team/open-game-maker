import { readCapabilities, readRoles, routeAsk, routeLabels, skillPack, skillsConfig } from '@ogm/game-repo-template';
import { describe, expect, it } from 'vitest';

import { createFeatureRoleRouter } from '../../src/intake/feature-role-routing.js';

const pack = skillPack();
const route = createFeatureRoleRouter(pack);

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

  it('retains gameplay and sprite roles when they fit every fidelity phase individually', () => {
    expect(route('Improve movement and update the sprite sheet', [], [])).toEqual(['role:sprite', 'role:gameplay']);
  });

  it('keeps UI and design roles when the full candidate set exceeds the real preload budget', () => {
    const title = 'Tune attack damage, enemies, bosses, sword, shield and hit feedback';
    const criteria = [
      'Build the HUD from the approved design export',
      'Add sound, particles, sprite sheets, mesh, dungeon lighting, movement, unlocks and multiplayer',
      'Add playtests, asset variants and visual polish to that concept',
    ];
    const roles = readRoles();
    const config = skillsConfig(roles, [{ slug: 'fixture' }]);
    const available = new Set(roles.map(({ label }) => label));
    const all = routeLabels(routeAsk([title, ...criteria].join('\n'), readCapabilities())).filter((label) =>
      available.has(label),
    );
    const selected = route(title, criteria, []);
    const files = new Map(pack.files.map(({ path, content }) => [path, content]));
    const sizes = new Map(
      pack.discovery.map(({ name, target }) => [name, Buffer.byteLength(files.get(`${target}/SKILL.md`)!)]),
    );
    const largestSet = Math.max(...[...sizes].filter(([name]) => name.startsWith('gm-set-')).map(([, bytes]) => bytes));
    const preloadBytes = (labels: string[]) =>
      Math.max(
        ...['phase:mock', 'phase:prototype', 'phase:build', 'phase:polish'].map((phase) => {
          const skills = new Set(['game:fixture', phase, ...labels].flatMap((label) => config.by_label[label]!));
          return [...skills].reduce((total, skill) => total + sizes.get(skill)!, largestSet);
        }),
      );

    expect(all[0]).toBe('role:combat');
    expect(preloadBytes(all)).toBeGreaterThan(config.preload_max_bytes);
    expect(selected.slice(0, 2)).toEqual(['role:ui', 'role:design']);
    expect(all).toEqual(expect.arrayContaining(selected));
    expect(preloadBytes(selected)).toBeLessThanOrEqual(config.preload_max_bytes);
  });
});
