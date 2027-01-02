import type { ControlDecl, GameManifest } from '@ogm/contracts';
import { paintedSceneryControls } from '@gm/sdk/scenery';

declare const __GM_SCENERY_ITEMS__: GameManifest['palette']['items'] | undefined;
const sceneryItems = typeof __GM_SCENERY_ITEMS__ === 'undefined' ? [] : __GM_SCENERY_ITEMS__;

/** Every setting of the game. The game, the editor and the publisher read this one list. */
export const controls: ControlDecl[] = [
  {
    id: 'player.speed',
    label: 'Speed',
    scope: 'global',
    path: '/globals/player.speed',
    widget: { kind: 'slider', min: 60, max: 400, step: 10, unit: 'px/s' },
    default: 160,
  },
  {
    id: 'player.jump',
    label: 'Jump height',
    scope: 'global',
    path: '/globals/player.jump',
    widget: { kind: 'slider', min: 200, max: 800, step: 20 },
    default: 420,
  },
  {
    id: 'level.width',
    label: 'Width',
    scope: 'global',
    path: '/globals/level.width',
    widget: { kind: 'count', min: 640, max: 4096, semantics: 'param' },
    default: 1280,
    applies: 'restart',
  },
  {
    id: 'sound.music',
    label: 'Music',
    scope: 'global',
    path: '/globals/sound.music',
    widget: { kind: 'asset', assetKind: 'music', list: true },
    default: [],
  },
  ...paintedSceneryControls,
];

/* Read by the game and by vite.config.ts, which writes it to dist/manifest.json for publishing. */
export const manifest: GameManifest = {
  id: 'game-2d',
  sdk: '*',
  title: 'Grey-box Platformer',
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
  capabilities: ['scenery', 'editor.project'],
  controls,
  editorCategories: [
    {
      id: 'level',
      label: 'Level',
      icon: 'map-folded',
      canvas: 'level',
      subcategories: [
        {
          id: 'pieces',
          label: 'Pieces',
          kind: 'assets',
          items: [
            { id: 'platform', label: 'Platform' },
            { id: 'start', label: 'Start' },
          ],
        },
        { id: 'scenery', label: 'Scenery', kind: 'assets', catalogue: {} },
      ],
      settings: { controls: ['level.width'] },
    },
    {
      /* What the creator draws here is read in places.ts, by the ids of these items. */
      id: 'map',
      label: 'Map',
      icon: 'bricks',
      canvas: 'scene',
      subcategories: [
        { id: 'places', label: 'Places', kind: 'scenes', pool: { label: 'In the game' }, view: 'side' },
        {
          id: 'pieces',
          label: 'Pieces',
          kind: 'assets',
          brush: true,
          items: [
            { id: 'platform', label: 'Platform', block: { color: '#727c91', height: 0 } },
            { id: 'start', label: 'Start', block: { color: '#e5a34d', height: 0 } },
          ],
        },
      ],
    },
    {
      id: 'arena',
      label: 'Arena',
      icon: 'swords-crossed',
      canvas: 'arena',
      subcategories: [
        {
          id: 'enemies',
          label: 'Enemies',
          icon: 'monster',
          kind: 'assets',
          items: [{ id: 'walker', label: 'Walker' }],
          fields: [
            { id: 'speed', label: 'Speed', kind: 'slider', min: 20, max: 200, step: 10, unit: 'px/s', default: 60 },
          ],
        },
      ],
    },
    {
      id: 'feel',
      label: 'Feel',
      icon: 'sliders',
      subcategories: [{ id: 'player', label: 'Player', kind: 'controls', controls: ['player.speed', 'player.jump'] }],
    },
    {
      id: 'sound',
      label: 'Sound',
      icon: 'music-note',
      subcategories: [{ id: 'music', label: 'Music', kind: 'controls', controls: ['sound.music'] }],
    },
  ],
  editor: {
    play: ['player.speed', 'player.jump', 'test.still'],
    test: [{ id: 'test.still', label: 'Enemies still', widget: { kind: 'toggle' }, default: false }],
  },
  palette: {
    categories: [
      { id: 'level', label: 'Level', kind: 'items' },
      { id: 'sprites', label: 'Items', kind: 'items' },
    ],
    items: [
      { prefab: 'platform', label: 'Platform', category: 'level' },
      { prefab: 'start', label: 'Start', category: 'level' },
      ...sceneryItems,
    ],
  },
  tools: ['select', 'place'],
  gizmos: {
    platform: ['translate'],
    start: ['translate'],
    ...Object.fromEntries(sceneryItems.map((item) => [item.prefab, ['translate']])),
  },
  grid: { size: 16, units: 'px' },
  saves: true,
  overrides: { aliases: {}, retired: [] },
};
