import type Phaser from 'phaser';

import { focusPlan, type FocusBackend, type FocusState, type PhaserFocusDeps } from './create.js';
import {
  depthRange,
  focusLayers,
  isLayer,
  layerDepths,
  layersIn,
  topLevel,
  worldY,
  type Layer,
  type LayerEffect,
} from './phaser-layers.js';

interface Applied {
  blur: Phaser.Filters.Blur;
  haze: Phaser.Filters.ColorMatrix;
}

/** One pass per layer; high uses the medium shader for smoother blur samples. */
const BLUR_STEPS = 1;
/** How far one Phaser blur pass reaches per unit offset: the low shader samples at 1.333, the medium at 3.23. */
const PASS_REACH = { low: 1.333, high: 3.2307692308 } as const;
function removeStale(applied: Map<Layer, Applied>, layers: LayerEffect[]): void {
  const current = new Set(layers.map(({ layer }) => layer));
  for (const [layer, entry] of applied) {
    if (current.has(layer)) continue;
    layer.filters?.internal.remove(entry.blur);
    layer.filters?.internal.remove(entry.haze);
    applied.delete(layer);
  }
}

/**
 * Phaser focus: each display-list object is a layer, blurred by its depth band (or its screen band in
 * tilt-shift) with a per-object filter and hazed toward the haze colour by depth. The hero (or the container
 * holding it) gets no filter, so its pixels stay exactly as drawn; no camera-wide filter ever touches it.
 */
export function createPhaserFocus(deps: PhaserFocusDeps, state: FocusState): FocusBackend {
  const { scene } = deps;
  const hero = deps.hero;
  const camera = deps.camera ?? scene.cameras.main;
  const applied = new Map<Layer, Applied>();
  let lastTime: number | undefined;
  let focus = { y: camera.height / 2, depth: Number.POSITIVE_INFINITY };
  let hazeColor: string | undefined;
  let hazeRgb = [0, 0, 0];

  function filtersFor(layer: Layer): Applied {
    let entry = applied.get(layer);
    if (!entry) {
      layer.enableFilters();
      const internal = layer.filters!.internal;
      entry = {
        haze: internal.addColorMatrix(),
        blur: internal.addBlur(0, 0, 0, 1, 0xffffff, BLUR_STEPS),
      };
      applied.set(layer, entry);
    }
    return entry;
  }

  return {
    update(timeMs) {
      const dt = lastTime === undefined ? 0 : timeMs - lastTime;
      lastTime = timeMs;
      const { config, atmosphere } = state;
      if (focusPlan(config).bypass) {
        for (const entry of applied.values()) entry.blur.active = entry.haze.active = false;
        return;
      }
      const heroRoot = hero && topLevel(hero);
      const layers = layersIn(scene.children.list, hero, heroRoot, camera, config.quality === 'minimal');
      const focalObject = heroRoot && !Array.isArray((heroRoot as Phaser.GameObjects.Container).list) ? heroRoot : hero;
      const heroLayer = focalObject && isLayer(focalObject) ? focalObject : undefined;
      const depths = layerDepths(layers, heroLayer, scene.children.list);
      const [min, max] = depthRange(depths);
      const heroDepth = heroLayer ? depths.get(heroLayer)! : max;
      const target = config.target;
      const point =
        target === 'player'
          ? heroLayer && { x: 0, y: worldY(heroLayer), z: heroDepth }
          : { x: target.x, y: target.y, z: target.z ?? heroDepth };
      if (point) {
        const followed = state.follower.step(point, dt);
        focus = { y: followed.y, depth: followed.z ?? max };
      }
      const haze = atmosphere.haze;
      if (haze?.color !== hazeColor) {
        hazeColor = haze?.color;
        // ColorMatrix offsets are 0-255 and the filter works on unpremultiplied colour.
        hazeRgb = [1, 3, 5].map((at) => Number.parseInt((hazeColor ?? '#000000').slice(at, at + 2), 16));
      }
      const blurQuality = config.quality === 'high' ? 1 : 0;
      const reach = PASS_REACH[config.quality === 'high' ? 'high' : 'low'] * BLUR_STEPS;
      const visible = focusLayers(layers, state, focus, min, max, camera.height, depths);
      removeStale(applied, visible);
      for (const { layer, radius, amount } of visible) {
        if (radius <= 0.25 && amount === 0) {
          const existing = applied.get(layer);
          if (existing) existing.blur.active = existing.haze.active = false;
          continue;
        }
        const entry = filtersFor(layer);
        entry.blur.active = radius > 0.25;
        entry.blur.quality = blurQuality;
        entry.blur.steps = BLUR_STEPS;
        entry.blur.x = entry.blur.y = radius / reach;
        entry.haze.active = amount > 0;
        const keep = 1 - amount;
        // prettier-ignore
        entry.haze.colorMatrix.set([
          keep, 0, 0, 0, amount * hazeRgb[0]!,
          0, keep, 0, 0, amount * hazeRgb[1]!,
          0, 0, keep, 0, amount * hazeRgb[2]!,
          0, 0, 0, 1, 0,
        ]);
      }
    },
    dispose() {
      for (const [layer, entry] of applied) {
        layer.filters?.internal.remove(entry.blur);
        layer.filters?.internal.remove(entry.haze);
      }
      applied.clear();
    },
  };
}
