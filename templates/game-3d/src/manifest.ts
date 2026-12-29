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
    id: 'level.size',
    label: 'Size',
    scope: 'global',
    path: '/globals/level.size',
    widget: { kind: 'count', min: 6, max: 40, semantics: 'param' },
    default: 12,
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
  presentation: { orientation: 'landscape', minLogical: { w: 640, h: 360 }, fit: 'responsive' },
  view: 'fixed',
  dimension: '3d',
  capabilities: ['editor.project', 'scenery'],
  controls,
  editorCategories: [
    {
      id: 'level',
      label: 'Level',
      icon: 'map-folded',
      canvas: 'level',
      subcategories: [{ id: 'scenery', label: 'Scenery', kind: 'assets', catalogue: {} }],
      settings: { controls: ['level.size', 'scenery.lighting'] },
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
    spawn: ['translate'],
    ...Object.fromEntries(palette.items.map((item) => [item.prefab, ['translate', 'rotateYaw']])),
  },
  grid: { size: 1, units: 'm' },
  saves: true,
  overrides: { aliases: {}, retired: [] },
};
