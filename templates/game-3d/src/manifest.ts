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

export const sceneryTerrainControl: ControlDecl = {
  id: 'scenery.terrain',
  label: 'Scenery terrain',
  scope: 'global',
  path: '/globals/scenery.terrain',
  widget: { kind: 'custom', renderer: 'game-overlay', id: 'scenery-terrain' },
  default: [],
};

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
  controls: [
    scenerySettingsControl,
    sceneryTerrainControl,
    ...(typeof __GM_PAINTED_SCENERY__ !== 'undefined' && __GM_PAINTED_SCENERY__ ? paintedSceneryControls : []),
  ],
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
