import type Phaser from 'phaser';

import { screenOverlays } from '../overlays.js';
import { blurForDepth, tiltShiftWeight } from './bands.js';
import type { FocusState } from './create.js';
import { hazeMix } from './haze.js';

export type Layer = Phaser.GameObjects.GameObject & {
  depth: number;
  y: number;
  getWorldTransformMatrix?(): { ty: number };
  enableFilters(): unknown;
  filters: { internal: Phaser.GameObjects.Components.FilterList } | null;
};

export function isLayer(object: Phaser.GameObjects.GameObject): object is Layer {
  const candidate = object as Partial<Layer>;
  return typeof candidate.enableFilters === 'function' && typeof candidate.depth === 'number';
}

function parentOf(object: Phaser.GameObjects.GameObject): Phaser.GameObjects.GameObject | undefined {
  if (object.parentContainer) return object.parentContainer;
  const list = object.displayList as unknown as Phaser.GameObjects.GameObject | null;
  return list?.type === 'Layer' ? list : undefined;
}

export function topLevel(object: Phaser.GameObjects.GameObject): Phaser.GameObjects.GameObject {
  let current = object;
  while (parentOf(current)) current = parentOf(current)!;
  return current;
}

export function worldY(layer: Layer): number {
  return layer.parentContainer ? (layer.getWorldTransformMatrix?.().ty ?? layer.y) : layer.y;
}

function inView(object: Layer, camera: Phaser.Cameras.Scene2D.Camera): boolean {
  const candidate = object as Layer & {
    getBounds?: () => { x: number; y: number; width: number; height: number };
    scrollFactorX?: number;
    scrollFactorY?: number;
  };
  const view = camera.worldView;
  if (!view || view.width <= 0 || view.height <= 0 || !candidate.getBounds) return true;
  let current: Phaser.GameObjects.GameObject | undefined = candidate;
  while (current) {
    const scrolled = current as Phaser.GameObjects.GameObject & { scrollFactorX?: number; scrollFactorY?: number };
    if ((scrolled.scrollFactorX ?? 1) !== 1 || (scrolled.scrollFactorY ?? 1) !== 1) return true;
    current = parentOf(current);
  }
  const bounds = candidate.getBounds();
  return (
    bounds.x + bounds.width > view.x &&
    bounds.x < view.x + view.width &&
    bounds.y + bounds.height > view.y &&
    bounds.y < view.y + view.height
  );
}

/** Containers are coordinate groups, so focus their children and leave the hero's ancestor chain crisp. */
export function layersIn(
  objects: Phaser.GameObjects.GameObject[],
  hero: Phaser.GameObjects.GameObject | undefined,
  heroRoot: Phaser.GameObjects.GameObject | undefined,
  camera: Phaser.Cameras.Scene2D.Camera,
  cullOffscreen: boolean,
  layers: Layer[] = [],
): Layer[] {
  for (const object of objects) {
    if (object === hero || screenOverlays.has(object)) continue;
    if (
      (object as Partial<Layer & { visible: boolean }>).visible === false ||
      (typeof object.willRender === 'function' && !object.willRender(camera))
    )
      continue;
    const children = (object as Phaser.GameObjects.Container).list;
    if (Array.isArray(children)) layersIn(children, hero, heroRoot, camera, cullOffscreen, layers);
    else if (object !== heroRoot && isLayer(object) && (!cullOffscreen || inView(object, camera))) layers.push(object);
  }
  return layers;
}

interface DepthNode {
  object: Phaser.GameObjects.GameObject;
  children: Map<Phaser.GameObjects.GameObject, DepthNode>;
  layer?: Layer;
}

interface DepthEntry {
  node: DepthNode;
  depth: number;
}

function depthTree(layers: Layer[]): Map<Phaser.GameObjects.GameObject, DepthNode> {
  const roots = new Map<Phaser.GameObjects.GameObject, DepthNode>();
  for (const layer of layers) {
    const path: Phaser.GameObjects.GameObject[] = [];
    for (let current: Phaser.GameObjects.GameObject | undefined = layer; current; current = parentOf(current))
      path.push(current);
    let children = roots;
    for (const object of path.reverse()) {
      let node = children.get(object);
      if (!node) {
        node = { object, children: new Map() };
        children.set(object, node);
      }
      if (object === layer) node.layer = layer;
      children = node.children;
    }
  }
  return roots;
}

/** Fit local bands inside their parent only when needed to preserve sibling order. */
function depthEntries(
  nodes: Map<Phaser.GameObjects.GameObject, DepthNode>,
  order: Phaser.GameObjects.GameObject[],
  center: number,
  lower: number | undefined,
  upper: number | undefined,
): DepthEntry[] {
  const positions = new Map(order.map((object, index) => [object, index]));
  const children = [...nodes.values()].sort(
    (a, b) =>
      (a.object as Layer).depth - (b.object as Layer).depth ||
      (positions.get(a.object) ?? 0) - (positions.get(b.object) ?? 0),
  );
  let negative = 0;
  let positive = 0;
  for (const child of children) {
    const depth = (child.object as Layer).depth;
    negative = Math.max(negative, -depth);
    positive = Math.max(positive, depth);
  }
  const backScale = lower === undefined || negative === 0 ? 1 : Math.min(1, ((center - lower) * 0.98) / negative);
  const frontScale = upper === undefined || positive === 0 ? 1 : Math.min(1, ((upper - center) * 0.98) / positive);
  return children.map((node) => {
    const depth = (node.object as Layer).depth;
    return { node, depth: center + depth * (depth < 0 ? backScale : frontScale) };
  });
}

function projectNode(
  node: DepthNode,
  depth: number,
  lower: number | undefined,
  upper: number | undefined,
  depths: Map<Layer, number>,
): void {
  if (node.layer) depths.set(node.layer, depth);
  if (!node.children.size) return;
  const children = (node.object as Phaser.GameObjects.Container).list;
  projectLevel(node.children, Array.isArray(children) ? children : [], depth, lower, upper, depths);
}

function projectTies(entries: DepthEntry[], lower: number, upper: number, depths: Map<Layer, number>) {
  let start = 0;
  let left = lower;
  for (let index = 0; index <= entries.length; index += 1) {
    const entry = entries[index];
    if (entry && !entry.node.layer) continue;
    const right = entry ? entry.depth : upper;
    const count = index - start;
    for (let item = 0; item < count; item += 1) {
      const min = left + ((right - left) * item) / count;
      const max = left + ((right - left) * (item + 1)) / count;
      projectNode(entries[start + item]!.node, (min + max) / 2, min, max, depths);
    }
    if (entry) projectNode(entry.node, entry.depth, entry.depth, entry.depth, depths);
    start = index + 1;
    left = right;
  }
}

function projectLevel(
  nodes: Map<Phaser.GameObjects.GameObject, DepthNode>,
  order: Phaser.GameObjects.GameObject[],
  center: number,
  parentLower: number | undefined,
  parentUpper: number | undefined,
  depths: Map<Layer, number>,
): void {
  const sorted = depthEntries(nodes, order, center, parentLower, parentUpper);
  for (let start = 0; start < sorted.length;) {
    let end = start + 1;
    const depth = sorted[start]!.depth;
    while (end < sorted.length && sorted[end]!.depth === depth) end += 1;
    const before = start > 0 ? depth - sorted[start - 1]!.depth : end < sorted.length ? sorted[end]!.depth - depth : 1;
    const after = end < sorted.length ? sorted[end]!.depth - depth : before;
    const lower =
      start > 0 ? depth - before * 0.49 : (parentLower ?? (end < sorted.length ? depth - before * 0.49 : undefined));
    const upper =
      end < sorted.length ? depth + after * 0.49 : (parentUpper ?? (start > 0 ? depth + after * 0.49 : undefined));
    if (end - start > 1) projectTies(sorted.slice(start, end), lower ?? depth - 0.49, upper ?? depth + 0.49, depths);
    else projectNode(sorted[start]!.node, depth, lower, upper, depths);
    start = end;
  }
}

export function layerDepths(
  layers: Layer[],
  hero: Layer | undefined,
  roots: Phaser.GameObjects.GameObject[],
): Map<Layer, number> {
  const depths = new Map<Layer, number>();
  projectLevel(depthTree(hero ? [...layers, hero] : layers), roots, 0, undefined, undefined, depths);
  return depths;
}

export function depthRange(depths: Map<Layer, number>): [number, number] {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const depth of depths.values()) {
    min = Math.min(min, depth);
    max = Math.max(max, depth);
  }
  return [min, max];
}

export interface LayerEffect {
  layer: Layer;
  radius: number;
  amount: number;
}

/** Minimal spends its six filters on visible objects that actually need blur or haze. */
export function focusLayers(
  layers: Layer[],
  state: FocusState,
  focus: { y: number; depth: number },
  min: number,
  max: number,
  height: number,
  depths: Map<Layer, number>,
): LayerEffect[] {
  const { config, atmosphere } = state;
  const span = Math.max(max - min, Number.EPSILON);
  const focus01 = Math.min(1, (focus.depth - min) / span);
  const effects = layers.map((layer) => {
    const depth = depths.get(layer)!;
    return {
      layer,
      radius:
        config.mode === 'tiltShift'
          ? tiltShiftWeight(config, 0.5 + (worldY(layer) - focus.y) / height) * 12
          : blurForDepth(config, (depth - min) / span, focus01),
      amount: hazeMix(atmosphere, max - depth),
    };
  });
  if (config.quality !== 'minimal') return effects;
  return effects
    .filter(({ radius, amount }) => radius > 0.25 || amount > 0)
    .sort((a, b) => Math.max(b.radius / 12, b.amount) - Math.max(a.radius / 12, a.amount))
    .slice(0, 6);
}
