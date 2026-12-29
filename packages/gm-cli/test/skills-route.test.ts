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
const labelsFor = (ask: string) => routeLabels(routeAsk(ask, readCapabilities(SKILLS)));

it('prints the default UI labels for newly covered asks', async () => {
  const game = await gm(['skills', 'route', 'Add an inventory screen']);
  expect(game.code).toBe(0);
  expect(game.out[0]).toBe('area:look role:ui');

  const app = await gm(['skills', 'route', 'Improve the app component']);
  expect(app.code).toBe(0);
  expect(app.out[0]).toBe('area:software role:app build-lane:web role:ui');
});

it.each([
  'Add an inventory screen to the OGM app',
  'Show the inventory screen in the app',
  "Update the OGM app's inventory screen",
  'Add an app inventory panel',
  'Improve the app navigation component',
  'Change the application dashboard',
])('uses the app UI route for %s', (ask) => {
  expect(labelsFor(ask)).toEqual(expect.arrayContaining(['build-lane:web', 'role:ui']));
  expect(labelsFor('Refactor app data storage')).not.toContain('role:ui');
  expect(labelsFor('Fix inventory logic when the app resumes after the screen locks')).not.toContain('role:ui');
  expect(labelsFor('Fix damage application when enemies go off screen')).not.toContain('role:ui');
});

/* Kevin 2026-11-29 (core #1627): skill routing hung on someone remembering the label; open-games #1182 shipped a plain
   UI because nobody added role:ui. The capability table reads the ask itself, so these asks are real ticket titles. */
describe('gm skills route', () => {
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
    expect(checkCapabilities(kinds, [{ label: 'role:ui', work: 'menus', skills: ['gm-core'] }], [])).toEqual([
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
      'role:app',
      'build-lane:web',
    ]);
  });

  it.each([
    'inventory screen',
    'inventory panel',
    'equipment screen',
    'crafting screen',
    'character screen',
    'quest log',
  ])('routes a game %s to the UI skills without assuming inventory logic is UI', (ask) => {
    expect(labelsFor(`Add an ${ask}`)).toEqual(['role:ui']);
    expect(labelsFor('Change inventory logic')).not.toContain('role:ui');
  });

  it.each(['app component', 'app components', 'app page', 'app panel', 'app dashboard'])(
    'routes an %s to the app and UI skills',
    (ask) => {
      expect(labelsFor(`Improve the ${ask}`)).toEqual(['role:app', 'build-lane:web', 'role:ui']);
    },
  );

  it('routes an app inventory screen to the app skills as well as UI', () => {
    expect(labelsFor('Add an app inventory screen')).toEqual(['role:ui', 'role:app', 'build-lane:web']);
  });

  it('does not route a game web component to the app skills', () => {
    expect(labelsFor('Build the game inventory screen as a web component')).toEqual(['role:ui']);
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
    expect(result.out).toEqual(['area:sound role:audio', 'audio  role:audio  (sound)']);
    const json = await gm(['skills', 'route', '--json', 'new pause menu']);
    expect(JSON.parse(json.out[0]!)).toEqual({
      area: 'area:look',
      labels: ['area:look', 'role:ui'],
      routes: [{ kind: 'game-ui', labels: ['role:ui'], hits: ['menu'] }],
    });
  });

  it('exits 1 when no kind matches, so a filer picks the area by hand', async () => {
    const result = await gm(['skills', 'route', 'bump the lockfile']);
    expect(result.code).toBe(1);
    expect(result.err).toEqual(['no kind of work matched: pick an area from gm-core/references/roles.md']);
  });
});

describe('gm skills route to role:controls', () => {
  /* #3436: controller and remapping asks load gamedev-craft-controls (focus loss, one confirm consumed once) through
     role:controls; core #3423 is a real controller-menu title. */
  it('routes controller and remapping asks to role:controls', () => {
    expect(labelsFor('On-screen controller menu mode: move focus between choices, ✓ forward and ✗ back')).toEqual(
      expect.arrayContaining(['role:ui', 'role:controls']),
    );
    expect(labelsFor('Let players rebind the gamepad buttons')).toEqual(['role:controls']);
    expect(labelsFor('Add control remapping and keybindings to settings')).toEqual(['role:controls']);
    expect(labelsFor('Tighten the controls')).toEqual(['role:controls']);
    expect(skillsConfig(readRoles(SKILLS)).by_label['role:controls']).toContain('gamedev-craft-controls');
  });
});
