import { editorSubcategories, type ArenaPlacement, type EditorCategory } from '@ogm/contracts/browser';

import { framePoint, movedPlace, useCanvasView, type PagePoint } from '../canvas-view';
import type { EditorShell } from '../shell';
import { turned, type PlacedThings } from './placed-things';

type Position = ArenaPlacement['position'];

/** The name of the card a thing came from: the game's own item, or for an approved asset its chip. */
function cardLabel(categories: readonly EditorCategory[], { enemy, asset }: ArenaPlacement): string {
  for (const chip of categories.flatMap(editorSubcategories)) {
    const items = chip.kind === 'assets' || chip.kind === 'test' ? chip.items : undefined;
    const card = asset === undefined ? items?.find(({ id }) => id === enemy) : chip.id === enemy ? chip : undefined;
    if (card) return card.label;
  }
  return enemy;
}

/**
 * The arena's things. The game shows a layout, not a drag, so a held thing's ring goes with the finger and the thing
 * follows when it is let go. The spot is the game's own answer, as when it was placed: the grid is not laid over it.
 */
export function arenaThings({ categories, editor }: EditorShell): PlacedThings {
  const { arena, compareRoot, frame, manifest, session } = editor;
  const layout = arena?.layout ?? [];
  const free = !arena?.playing && !arena?.recoveryRequired && !session.readOnly;
  const placed = (id: string | undefined) => layout.find((entry) => entry.id === id);
  const change = (ids: readonly string[], next: (entry: ArenaPlacement) => ArenaPlacement) =>
    arena?.edit((now) => now.map((entry) => (ids.includes(entry.id) ? next(entry) : entry))) ?? false;
  return {
    ids: layout.map(({ id }) => id),
    thing(id) {
      const entry = placed(id);
      if (!entry) return undefined;
      const turns = manifest.gizmos?.[entry.enemy]?.includes('rotateYaw') ?? false;
      return { id: entry.id, label: cardLabel(categories, entry), moves: free, turns: free && turns };
    },
    remove: (ids) => void arena?.edit((now) => now.filter(({ id }) => !ids.includes(id))),
    move(ids, at) {
      let by: PagePoint = { x: 0, y: 0 };
      const place = (id: string) => useCanvasView.getState().places.get(id);
      const letGo = () => useCanvasView.setState({ held: undefined });
      const land = async () => {
        const [first] = ids;
        const thing = placed(first);
        const from = first === undefined ? undefined : (place(first) ?? framePoint(compareRoot, at));
        const spot = from && movedPlace(compareRoot, from, by);
        if (!thing || !spot || spot.x < 0 || spot.x > 1 || spot.y < 0 || spot.y > 1) return;
        const position = await frame?.project(spot.x, spot.y, thing.asset ?? thing.enemy).catch(() => null);
        if (!position) return;
        /* The others keep their distances from it. */
        const beside = ({ position: old }: ArenaPlacement) =>
          old.map((value, axis) => value + position[axis]! - thing.position[axis]!) as Position;
        /* Their rings stay where they were let go until the game says where the things are. */
        const places = new Map(useCanvasView.getState().places);
        for (const id of ids) {
          const old = places.get(id);
          if (old) places.set(id, movedPlace(compareRoot, old, by));
        }
        const moved = change(ids, (entry) => ({ ...entry, position: entry.id === first ? position : beside(entry) }));
        if (moved) useCanvasView.setState({ places });
      };
      return {
        to(pixels) {
          by = pixels;
          useCanvasView.setState({ held: { ids, ...by } });
        },
        drop: () => void land().finally(letGo),
        cancel: letGo,
      };
    },
    turn(id) {
      let clockwise = 0;
      return {
        to: (degrees) => void (clockwise = degrees),
        drop: () =>
          void change([id], (entry) => ({ ...entry, rotationY: turned(entry.rotationY, clockwise, manifest) })),
        cancel: () => {},
      };
    },
  };
}
