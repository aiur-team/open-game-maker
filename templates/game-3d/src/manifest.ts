import type { ControlDecl, GameManifest } from '@ogm/contracts';
import { paintedSceneryControls, sceneryPalette } from '@gm/sdk/scenery';

declare const __GM_SCENERY_PALETTE__: GameManifest['palette'] | undefined;
declare const __GM_PAINTED_SCENERY__: boolean | undefined;
const palette = typeof __GM_SCENERY_PALETTE__ === 'undefined' ? sceneryPalette([], []) : __GM_SCENERY_PALETTE__;

export const scenerySettingsControl: ControlDecl = {
  id: 'scenery.lighting',
  label: 'Scenery light',
  scope: 'global',
  path: '/globals/scenery.lighting',
  widget: {
    kind: 'choice',
    options: [
      { value: 'warm-forest', label: 'Warm forest' },
      { value: 'night', label: 'Night' },
      { value: 'cave', label: 'Cave' },
    ],
  },
  default: 'warm-forest',
};

/** Every setting of the game. The game, the editor and the publisher read this one list. */
export const controls: ControlDecl[] = [
  scenerySettingsControl,
  {
    id: 'player.speed',
    label: 'Speed',
    scope: 'global',
    path: '/globals/player.speed',
    widget: { kind: 'slider', min: 1, max: 10, step: 0.5, unit: 'm/s' },
    default: 4,
  },
  {
    id: 'player.jump',
    label: 'Jump height',
    scope: 'global',
    path: '/globals/player.jump',
    widget: { kind: 'slider', min: 3, max: 9, step: 0.5 },
    default: 5,
  },
  {
    id: 'sound.music',
    label: 'Music',
    scope: 'global',
    path: '/globals/sound.music',
    widget: { kind: 'asset', assetKind: 'music', list: true },
    default: [],
  },
  ...(typeof __GM_PAINTED_SCENERY__ !== 'undefined' && __GM_PAINTED_SCENERY__ ? paintedSceneryControls : []),
];

/* Read by the game and by vite.config.ts, which writes it to dist/manifest.json for publishing. */
export const manifest: GameManifest = {
  id: 'game-3d',
  sdk: '*',
  title: '3D Game',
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
  },
  /* It opens in play. With a title, say how the game starts instead: start: { tap, keys, pad } (docs: input check). */
  playArea: { directToPlay: true },
  /* Every key and what it does. The game, the app's controls menu and the release check read this one list. */
  controlBindings: {
    KeyW: 'move.up',
    ArrowUp: 'move.up',
    KeyS: 'move.down',
    ArrowDown: 'move.down',
    KeyA: 'move.left',
    ArrowLeft: 'move.left',
    KeyD: 'move.right',
    ArrowRight: 'move.right',
    Space: 'jump',
  },
  presentation: { orientation: 'landscape', minLogical: { w: 640, h: 360 }, fit: 'responsive' },
  view: 'fixed',
  dimension: '3d',
  capabilities: ['editor.project', 'live-edit', 'scenery'],
  controls,
  editorCategories: [
    {
      /* What the creator draws here is read in plan.ts, by the ids of these items. */
      id: 'map',
      label: 'Map',
      icon: 'bricks',
      canvas: 'scene',
      subcategories: [
        {
          id: 'pieces',
          label: 'Pieces',
          kind: 'assets',
          brush: true,
          items: [
            { id: 'floor', label: 'Floor', block: { color: '#717b74', height: 0 } },
            { id: 'wall', label: 'Wall', block: { color: '#89929a', height: 1.5 } },
            { id: 'opening', label: 'Opening', block: { color: '#b9c98f', height: 0 } },
            { id: 'start', label: 'Start', block: { color: '#e5a34d', height: 0.2 } },
          ],
        },
        {
          id: 'places',
          label: 'Places',
          kind: 'scenes',
          pool: { label: 'In the game' },
          starts: {
            tiles: { '#': 'floor', w: 'wall', o: 'opening', s: 'start' },
            shapes: [
              {
                id: 'hall',
                label: 'Hall',
                rows: ['###########', '##w##w##w##', 's#########o', '##w##w##w##', '###########'],
              },
              {
                id: 'corner',
                label: 'Street corner',
                rows: ['.....ooo', '.....###', '.....###', '....w###', 'o#######', 'o##s####', 'o#######'],
              },
            ],
          },
        },
      ],
    },
    {
      id: 'level',
      label: 'Level',
      icon: 'map-folded',
      canvas: 'level',
      subcategories: [{ id: 'scenery', label: 'Scenery', kind: 'assets', catalogue: {} }],
      settings: { controls: ['scenery.lighting'] },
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
            { id: 'speed', label: 'Speed', kind: 'slider', min: 0.5, max: 6, step: 0.5, unit: 'm/s', default: 2 },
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
  palette,
  tools: ['select', 'place'],
  gizmos: {
    ...Object.fromEntries(palette.items.map((item) => [item.prefab, ['translate', 'rotateYaw']])),
  },
  grid: { size: 1, units: 'm' },
  saves: true,
  overrides: { aliases: {}, retired: [] },
};
