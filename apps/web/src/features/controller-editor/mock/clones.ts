import type { CloneItem } from './design-model';

/*
 * Round-5 mock (core #3402): the layouts the Edit list copies. Other games' manifests are not loaded in the app (a
 * game sends its inputs only when it runs), so the mock carries the five migrated games' controls as fractions of
 * the phone frame, read from open-games main 6d66dbd9d. The build reads each game's published controls instead.
 */
const LEFT_STICK: CloneItem = { kind: 'single', type: 'stick', x: 0.18, y: 0.74 };

const LAYOUTS: Record<string, CloneItem[]> = {
  blobs: [
    { kind: 'single', type: 'button', x: 0.16, y: 0.8, size: 150 },
    { kind: 'single', type: 'button', x: 0.84, y: 0.8, size: 150 },
  ],
  'dusk helm': [
    LEFT_STICK,
    { kind: 'single', type: 'button', x: 0.86, y: 0.84, size: 120 },
    { kind: 'single', type: 'button', x: 0.7, y: 0.88 },
    { kind: 'single', type: 'button', x: 0.74, y: 0.72 },
    { kind: 'single', type: 'button', x: 0.9, y: 0.66 },
    { kind: 'single', type: 'button', x: 0.88, y: 0.5, size: 80 },
  ],
  'goblin cellar': [
    LEFT_STICK,
    {
      kind: 'single',
      type: 'stick',
      x: 0.82,
      y: 0.74,
      float: true,
      zone: { x: 0.55, y: 0.5, width: 0.45, height: 0.5 },
    },
    { kind: 'single', type: 'button', x: 0.5, y: 0.88 },
    { kind: 'single', type: 'button', x: 0.08, y: 0.42, size: 80 },
    { kind: 'single', type: 'button', x: 0.92, y: 0.42, size: 80 },
  ],
  'house of loki': [LEFT_STICK, { kind: 'diamond', x: 0.8, y: 0.74 }],
  restorebound: [
    LEFT_STICK,
    { kind: 'single', type: 'button', x: 0.86, y: 0.8, size: 115 },
    { kind: 'single', type: 'button', x: 0.72, y: 0.68 },
  ],
};

/* Case, accents, hyphens and spacing don't matter: "Dusk-Helm" and "dusk  helm" both find Dusk Helm. */
const key = (title: string) =>
  title
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** The layout a game's title names, or a stick and two buttons for a game the mock has no copy of. */
export function cloneItemsFor(title: string): CloneItem[] {
  return (
    LAYOUTS[key(title)] ?? [
      LEFT_STICK,
      { kind: 'single', type: 'button', x: 0.86, y: 0.8 },
      { kind: 'single', type: 'button', x: 0.74, y: 0.68 },
    ]
  );
}
