import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type AssemblyPlacement } from '@gm/sdk/iso';
import { boundary, verticesForOpenings, type BoundaryEdge } from '@gm/sdk/nav';

/** A made-up isometric pack, measured the way a pack adapter reports it. */
export const FENCE = 'pack:fence-b@1';
export const POST = 'pack:stone-post@1';
export const ARCH = 'pack:wall-arch@1';

const FENCE_EDGES = { E: 'yMax', N: 'xMax', S: 'xMin', W: 'yMin' } as const;
const WALL_EDGES = { E: 'xMax', N: 'yMin', S: 'yMax', W: 'xMin' } as const;
const FACINGS = ['E', 'N', 'S', 'W'] as const;

const card = (alpha: readonly number[], edges?: Record<(typeof FACINGS)[number], string>) =>
  Object.fromEntries(
    FACINGS.map((facing) => [
      facing,
      { alpha_bounds: { value: alpha }, ...(edges ? { edges: { value: [edges[facing]] } } : {}) },
    ]),
  );
const cards: Record<string, unknown> = {
  [FENCE]: card([0, 90, 80, 238], FENCE_EDGES),
  [POST]: card([64, 110, 192, 238]),
  [ARCH]: card([56, 70, 150, 218], WALL_EDGES),
};
const facts = {
  conventions: { tile: { value: { footprint: [128, 64] } } },
  structuralImageBounds: {
    value: { [FENCE]: { size: [128, 256] }, [POST]: { size: [256, 256] }, [ARCH]: { size: [256, 256] } },
  },
  inspectedGatePost: {
    value: {
      asset: POST,
      facing: 'E',
      scale: 0.4,
      elevation: 0.5,
      socket: { x: 0, y: 0 },
      fenceAsset: FENCE,
      fenceEdge: 'yMax',
    },
  },
};

export const adapter = { ...facts, structuralCardFacts: (id: string) => cards[id] };

/** Installs the made-up pack's adapter in a game folder, as pnpm would. */
export function installAdapter(game: string, set: string, source?: string): void {
  const dir = join(game, 'node_modules', '@gm', `pack-${set}`);
  mkdirSync(dir, { recursive: true });
  const exports = { '.': { types: './index.d.ts', import: './index.js' } };
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: `@gm/pack-${set}`, type: 'module', exports }));
  const constants = Object.entries(facts).map(([name, value]) => `export const ${name} = ${JSON.stringify(value)};`);
  const measured = `const cards = ${JSON.stringify(cards)};\nexport const structuralCardFacts = (id) => cards[id];`;
  writeFileSync(join(dir, 'index.js'), source ?? [...constants, measured].join('\n'));
}

/** A closed fence around cells, with one opening between two of the measured posts. */
export function fenceRing(cells: readonly { x: number; y: number }[], opening: BoundaryEdge): AssemblyPlacement[] {
  const fence = boundary(cells, [opening]).map(({ cell, edge }) => ({
    cell,
    layer: 'wall' as const,
    asset: FENCE,
    facing: FACINGS.find((facing) => FENCE_EDGES[facing] === edge)!,
    solid: true,
  }));
  const posts = verticesForOpenings(boundary(cells), [opening]).map((cell) => ({
    cell,
    layer: 'decor' as const,
    asset: POST,
    facing: 'E' as const,
    scale: 0.4,
    elevation: 0.5,
    role: 'post',
    solid: false,
  }));
  return [...fence, ...posts];
}
