import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  checkCapabilities,
  readCapabilities,
  readRoles,
  routeAsk,
  routeLabels,
  skillsConfig,
} from '@ogm/game-repo-template';

import { gm } from './helpers.js';

const SKILLS = fileURLToPath(new URL('../../../skills/', import.meta.url));

/* Kevin 2026-11-29 (core #1627): skill routing hung on someone remembering the label; open-games #1182 shipped a plain
   UI because nobody added role:ui. The capability table reads the ask itself, so these asks are real ticket titles. */
describe('gm skills route', () => {
  const labelsFor = (ask: string) => routeLabels(routeAsk(ask, readCapabilities(SKILLS)));

  it('names only labels a mapping loads, and gives each word to one kind', () => {
    const roles = readRoles(SKILLS);
    const mapped = Object.keys(skillsConfig(roles).by_label);
    expect(checkCapabilities(readCapabilities(SKILLS), roles, mapped)).toEqual([]);
  });

  it('refuses an unmapped label and a word two kinds claim', () => {
    const kinds = [
      { kind: 'a', labels: ['role:ui'], match: ['menu'] },
      { kind: 'b', labels: ['role:painter'], match: ['Menu'] },
    ];
    expect(checkCapabilities(kinds, [{ label: 'role:ui', skills: ['gm-core'] }], [])).toEqual([
      'b: role:painter is not a mapped label',
      'b: "Menu" is already a\'s',
    ]);
  });

  it('routes UI asks to role:ui and a design-source ask to role:design as well', () => {
    expect(labelsFor('Blobs: HUD characters keep one size (they grow and overlap the keys)')).toEqual(['role:ui']);
    expect(labelsFor('Blobs: sound effects on menu taps (modes, pieces, characters, Play)')).toEqual(
      expect.arrayContaining(['role:audio', 'role:ui']),
    );
    expect(labelsFor('Bake-off arm 3a: Blobs pause screen from its code design source')).toEqual([
      'role:ui',
      'role:design',
    ]);
    expect(labelsFor("Account screen with role and 'View the app as' from the approved design")).toEqual([
      'role:ui',
      'role:design',
      'build-lane:web',
    ]);
  });

  it('keeps gameplay asks off role:ui when they only mention a control', () => {
    const labels = labelsFor('Goblin Cellar: spin attack on a held attack button');
    expect(labels).toContain('role:combat');
    expect(labels).not.toContain('role:ui');
    expect(labelsFor('Goblin Cellar: roguelike randomized levels (research spike)')).toEqual(['role:setting']);
  });

  it('matches whole words and plurals only', () => {
    const kinds = [{ kind: 'ui', labels: ['role:ui'], match: ['hud', 'menu'] }];
    expect(routeAsk('Hudson menus', kinds)).toEqual([{ kind: 'ui', labels: ['role:ui'], hits: ['menu'] }]);
  });

  it('routes an external game import to role:import-game', () => {
    expect(labelsFor('Import an external game from GitHub')).toEqual(['role:import-game']);
  });

  it('prints the labels first, then each kind with the words it matched', async () => {
    const result = await gm(['skills', 'route', 'Blobs: block clears get their own sound']);
    expect(result.code).toBe(0);
    expect(result.out).toEqual(['role:audio', 'audio  role:audio  (sound)']);
    const json = await gm(['skills', 'route', '--json', 'new pause menu']);
    expect(JSON.parse(json.out[0]!)).toEqual({
      labels: ['role:ui'],
      routes: [{ kind: 'game-ui', labels: ['role:ui'], hits: ['menu'] }],
    });
  });

  it('exits 1 when no kind matches, so a filer picks roles by hand', async () => {
    const result = await gm(['skills', 'route', 'bump the lockfile']);
    expect(result.code).toBe(1);
    expect(result.err).toEqual(['no kind of work matched: pick role labels from gm-core/references/roles.md']);
  });
});
