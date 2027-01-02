import type { ControlDecl, GameManifest } from '@ogm/contracts';

import gmManifest from '../gm.manifest.json' with { type: 'json' };

/** Every setting of the game. The game, the editor and the publisher read this one list. */
export const controls: ControlDecl[] = [
  {
    id: 'player.speed',
    label: 'Player speed',
    scope: 'global',
    path: '/globals/player.speed',
    widget: { kind: 'slider', min: 60, max: 400, step: 10, unit: 'px/s' },
    default: 160,
  },
  {
    id: 'level.width',
    label: 'Level width',
    scope: 'global',
    path: '/globals/level.width',
    widget: { kind: 'count', min: 640, max: 4096, semantics: 'param' },
    default: 1280,
  },
];

export const manifest: GameManifest = {
  id: gmManifest.id,
  sdk: '*',
  title: 'Grey-box Multiplayer',
  inputs: {
    actions: { move: 'stick', jump: 'button' },
    controls: {
      gameplay: {
        layout: 'stick',
        stick: 'move',
        buttonLayout: 'diamond',
        buttons: [{ action: 'jump', icon: 'jump', label: 'Jump', behavior: 'tap', slot: 'bottom' }],
      },
    },
    /* The stick is drawn whole. Take a line out as soon as that way does something. */
    doesNothing: {
      'move.up': { when: 'playing: the player only walks left and right, and jumps with the button' },
      'move.down': { when: 'playing: the player only walks left and right' },
    },
  },
  /* It opens in play. With a title, say how the game starts instead: start: { tap, keys, pad } (docs: input check). */
  playArea: { directToPlay: true },
  /* Every key and what it does. The game, the app's controls menu and the release check read this one list. */
  controlBindings: {
    KeyA: 'move.left',
    ArrowLeft: 'move.left',
    KeyD: 'move.right',
    ArrowRight: 'move.right',
    Space: 'jump',
  },
  presentation: { orientation: 'landscape', minLogical: { w: 640, h: 480 }, fit: 'fixed' },
  view: 'side',
  dimension: '2d',
  capabilities: gmManifest.capabilities,
  maxPlayers: gmManifest.maxPlayers,
  net: gmManifest.net as GameManifest['net'],
  palette: {
    categories: [{ id: 'level', label: 'Level', kind: 'items' }],
    items: [{ prefab: 'platform', label: 'Platform', category: 'level' }],
  },
  tools: ['select', 'place'],
  gizmos: { platform: ['translate'] },
  grid: { size: 16, units: 'px' },
  /* Play and chat, until the game declares what can be edited (gm-tunables). */
  editorCategories: [],
  saves: true,
  controls,
  overrides: { aliases: {}, retired: [] },
};
