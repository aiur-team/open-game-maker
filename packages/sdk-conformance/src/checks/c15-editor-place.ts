import type { Patch } from '@ogm/contracts/bridge';
import { editorItems, editorSubcategories } from '@ogm/contracts/browser';
import type { ArenaPlacement } from '@ogm/contracts/game';

import { firstDifference } from '../json.js';
import type { Check, CheckContext, FramePoint, Session } from '../types.js';
import { fail, message, pass, unchecked, withSession } from './util.js';

type Position = [number, number, number];
type Design = Record<string, unknown> & { entities?: Record<string, unknown> };
/** Puts a thing at a position of the game, or takes it away. */
type Put = (position?: Position) => Promise<void>;

/** What the SDK answers for a game without `validatePlacement`. The arena then takes every spot. */
const UNSUPPORTED = 'placement is not supported';
/** How far apart the two spots are, and the least a moved thing must go, in parts of the frame. */
const APART = 0.15;
const MOVED = 0.02;

/** Points of the frame to try, from the middle outwards. */
const TRIED: FramePoint[] = [0.5, 0.3, 0.7, 0.15, 0.85]
  .flatMap((y) => [0.5, 0.3, 0.7, 0.15, 0.85].map((x) => ({ x, y })))
  .sort((a, b) => fromMiddle(a) - fromMiddle(b));

function fromMiddle({ x, y }: FramePoint): number {
  return distance({ x, y }, { x: 0.5, y: 0.5 });
}

function distance(a: FramePoint, b: FramePoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Two spots apart from each other where the game takes this thing. */
async function spots(session: Session, prefab: string, inArena: boolean): Promise<Position[]> {
  const found: { at: FramePoint; position: Position }[] = [];
  for (const at of TRIED) {
    /* Sideways, as a thing may fall to the floor under it. */
    if (found.some((other) => Math.abs(other.at.x - at.x) < APART)) continue;
    const position = await session.project(at, prefab);
    const answer = position && (await session.validatePlacement(prefab, position));
    if (!position || !answer) continue;
    if (answer.ok || (inArena && answer.reason === UNSUPPORTED)) found.push({ at, position });
    if (found.length === 2) break;
  }
  return found.map(({ position }) => position);
}

/** Places a thing, moves it and takes both back, as the editor does. Gives what went wrong. */
async function placeMoveUndo(session: Session, label: string, id: string, put: Put, [from, to]: Position[]) {
  const where = async () => (await session.places([id]))[id] ?? null;
  const before = await session.text();
  await put(from);
  const placed = await where();
  if (!placed) return `${label} was placed and is not on the screen`;
  await put(to);
  const moved = await where();
  if (!moved) return `${label} was moved and is not on the screen`;
  if (distance(placed, moved) < MOVED) return `${label} stayed where it was`;
  await put(from);
  const back = await where();
  if (!back || distance(placed, back) >= MOVED) return `${label}: undoing the move did not bring it back`;
  await put();
  if (await where()) return `${label}: undo left it on the screen`;
  const left = firstDifference(await session.text(), before);
  return left === null ? undefined : `${label}: undo left ${left} changed`;
}

function levelPut(session: Session, { design, manifest }: CheckContext['game'], prefab: string, id: string): Put {
  let doc = structuredClone(design) as Design;
  return async (position) => {
    const isThere = doc.entities?.[id] !== undefined;
    const entities = { ...doc.entities };
    const pose = position && { position };
    /* The same entity and patches as the editor's `placedEntity` and `updateEntityPoseIntent`. */
    if (pose) entities[id] = { id, prefab, level: manifest.view, origin: 'creator', props: { pose } };
    else delete entities[id];
    const patch: Patch = !pose
      ? { op: 'remove', path: ['entities', id] }
      : isThere
        ? { op: 'replace', path: ['entities', id, 'props', 'pose'], value: pose }
        : { op: 'add', path: ['entities', id], value: entities[id] };
    doc = { ...doc, entities };
    await session.applyDesign(doc, [patch]);
  };
}

const arenaPut =
  (session: Session, item: Pick<ArenaPlacement, 'enemy' | 'data'>, id: string): Put =>
  (position) =>
    session.arena({ phase: 'edit', layout: position ? [{ ...item, id, position }] : [] });

/** What the editor hands over with a new thing of an item: its own values, and the default of every field. */
function dataOf(fields: readonly { id: string; default?: unknown }[] = [], own: Record<string, unknown> = {}) {
  const values = fields.filter((field) => field.default !== undefined).map((field) => [field.id, field.default]);
  return { ...Object.fromEntries(values), ...own };
}

/** Each of the game's own things can be placed, moved and taken back, on the level and in the arena. */
export const c15EditorPlace: Check = {
  id: 'C15',
  name: 'editor-place',
  /* A picture or two for each step of each thing. */
  timeoutMs: ({ game }) => 120_000 + (game.manifest.editorCategories ?? []).flatMap(editorItems).length * 20_000,
  async run(ctx) {
    const categories = (ctx.game.manifest.editorCategories ?? []).filter(({ canvas }) => canvas);
    const entries = categories.flatMap(({ canvas, subcategories }) =>
      editorSubcategories({ subcategories }).flatMap((entry) =>
        entry.kind === 'assets' ? [{ ...entry, canvas }] : [],
      ),
    );
    const things = entries.flatMap(({ canvas, fields, items = [] }) =>
      canvas === 'scene' ? [] : items.map((item) => ({ canvas, item, data: dataOf(fields, item.data) })),
    );
    const notes = [
      ...(entries.some(({ canvas }) => canvas === 'scene') ? ['things on map scenes'] : []),
      ...(entries.some(({ canvas, catalogue }) => canvas !== 'scene' && catalogue) ? ['catalogue assets'] : []),
    ];
    const note = notes.length ? `; not checked: ${notes.join(', ')}` : '';
    if (!things.length)
      return unchecked(`the game has no things of its own to place on a level or in the arena${note}`);
    return withSession(ctx, {}, async (session) => {
      const missing = ['project', 'track'].filter((name) => !session.support.includes(name));
      if (missing.length) return fail(`nothing can be placed and followed: the build lacks ${missing.join(', ')}`);
      await session.setMode('edit');
      const faults: string[] = [];
      const played = await session.text();
      for (const [index, { canvas, item, data }] of things.entries()) {
        const inArena = canvas === 'arena';
        const id = `e_conf${index}`;
        const put = inArena
          ? arenaPut(session, { enemy: item.id, data }, id)
          : levelPut(session, ctx.game, item.id, id);
        try {
          /* The arena may be another place, with another view of it. */
          if (inArena) await put();
          const found = await spots(session, item.id, inArena);
          const fault =
            found.length < 2
              ? `${item.id}: the game takes it at ${found.length ? 'only one spot' : 'no spot'} of the screen`
              : await placeMoveUndo(session, item.id, id, put, found);
          if (fault) faults.push(fault);
          if (inArena) await session.arena({ phase: 'close', layout: [] });
        } catch (error) {
          faults.push(`${item.id}: ${message(error)}`);
        }
      }
      const left = faults.length ? null : firstDifference(await session.text(), played);
      if (left !== null) faults.push(`closing the arena left ${left} changed`);
      if (faults.length) return fail(faults.join('; '));
      return pass(`${things.map(({ item }) => item.id).join(', ')}: placed, moved and undone${note}`);
    });
  },
};
