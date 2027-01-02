import type { Patch } from '@ogm/contracts/bridge';
import { editorSubcategories, type EditorItem } from '@ogm/contracts/browser';
import type { ArenaPlacement, GameManifest } from '@ogm/contracts/game';

import { firstDifference } from '../json.js';
import type { Check, CheckContext, FramePoint, Session } from '../types.js';
import { fail, message, OLDER_SDK, pass, unchecked, withSession } from './util.js';

type Position = [number, number, number];
type Design = Record<string, unknown> & { entities?: Record<string, unknown> };
/** Puts a thing at a position of the game, or takes it away. */
type Put = (position?: Position) => Promise<void>;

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

type Spot = { at: FramePoint; position: Position };
type Kind = { item: Pick<EditorItem, 'id'>; data: Record<string, unknown>; canvas: 'level' | 'arena' };

/** Where the editor puts a thing dropped at a point. Without `editor.project` a level is the frame itself. */
async function positionAt(session: Session, { item, canvas }: Kind, at: FramePoint): Promise<Position | null> {
  const { capabilities, dimension, presentation } = session.manifest;
  if (canvas === 'arena' || capabilities.includes('editor.project')) return session.project(at, item.id);
  const [x, y] = [at.x * presentation.minLogical.w, at.y * presentation.minLogical.h];
  return dimension === '2d' ? [x, y, 0] : [x, 0, y];
}

/** Two spots apart from each other for this thing. Only a level asks the game whether the thing may stand there. */
async function spots(session: Session, kind: Kind): Promise<Spot[]> {
  const found: Spot[] = [];
  for (const at of TRIED) {
    /* Sideways, as a thing may fall to the floor under it. */
    if (found.some((other) => Math.abs(other.at.x - at.x) < APART)) continue;
    const position = await positionAt(session, kind, at);
    if (!position) continue;
    const isFree = kind.canvas === 'arena' || (await session.validatePlacement(kind.item.id, position))?.ok;
    if (isFree) found.push({ at, position });
    if (found.length === 2) break;
  }
  return found;
}

/** Places a thing, moves it and takes both back, as the editor does. Gives what went wrong. */
async function placeMoveUndo(session: Session, kind: Kind, id: string, put: Put): Promise<string | undefined> {
  /* The canvas may have a view of its own, which a spot is read through. */
  await session.draw();
  const [from, to] = await spots(session, kind);
  if (!from || !to) return `the game takes it at ${from ? 'only one spot' : 'no spot'} of the screen`;
  const where = async () => (await session.places([id]))[id] ?? null;
  const before = await session.text();
  await put(from.position);
  const placed = await where();
  if (!placed) return 'placed, and it is not on the screen';
  /* A fight may begin with a view that follows what is in it. */
  if (kind.canvas === 'level' && Math.abs(placed.x - from.at.x) > APART) return 'it stands beside where it was put';
  await put(to.position);
  const moved = await where();
  if (!moved) return 'moved, and it is not on the screen';
  if (distance(placed, moved) < MOVED) return 'it stayed where it was';
  await put(from.position);
  const back = await where();
  if (!back || distance(placed, back) >= MOVED) return 'undoing the move did not bring it back';
  await put();
  if (await where()) return 'undo left it on the screen';
  /* An arena may count and roll dice until it closes, when the SDK puts the player's run back. */
  const left = kind.canvas === 'level' ? firstDifference(await session.text(), before) : null;
  return left === null ? undefined : `undo left ${left} changed`;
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

/** Checks one thing and leaves the game as it was, whatever went wrong, so that the next one is judged by itself. */
async function faultOf(session: Session, game: CheckContext['game'], kind: Kind, id: string) {
  const inArena = kind.canvas === 'arena';
  const before = await session.text();
  let fault: string | undefined;
  try {
    const put = inArena
      ? arenaPut(session, { enemy: kind.item.id, data: kind.data }, id)
      : levelPut(session, game, kind.item.id, id);
    if (inArena) await put();
    fault = await placeMoveUndo(session, kind, id, put);
  } catch (error) {
    fault = message(error);
  }
  try {
    if (inArena) await session.arena({ phase: 'close', layout: [] });
    else if (fault) await session.applyDesign(game.design, [{ op: 'remove', path: ['entities', id] }]);
  } catch (error) {
    fault ??= message(error);
  }
  const left = inArena && !fault ? firstDifference(await session.text(), before) : null;
  return left === null ? fault : `closing the arena left ${left} changed`;
}

/** The game's own things by where they go, and what else could be placed and is not looked at. */
function thingsOf({ editorCategories = [] }: GameManifest): { things: Kind[]; note: string } {
  const entries = editorCategories.flatMap((category) =>
    editorSubcategories(category).flatMap((entry) =>
      entry.kind === 'assets' ? [{ ...entry, canvas: category.canvas }] : [],
    ),
  );
  const things = entries.flatMap(({ canvas, fields, items = [] }) =>
    canvas === 'level' || canvas === 'arena'
      ? items.map((item) => ({ canvas, item, data: dataOf(fields, item.data) }))
      : [],
  );
  const notes = [
    ...(entries.some(({ canvas }) => canvas === 'scene') ? ['things on map scenes'] : []),
    ...(entries.some(({ canvas, catalogue }) => canvas !== 'scene' && catalogue) ? ['catalogue assets'] : []),
  ];
  return { things, note: notes.length ? `; not checked: ${notes.join(', ')}` : '' };
}

/** Each of the game's own things can be placed, moved and taken back, on the level and in the arena. */
export const c15EditorPlace: Check = {
  id: 'C15',
  name: 'editor-place',
  /* A picture or two for each step of each thing. */
  timeoutMs: ({ game }) => 120_000 + thingsOf(game.manifest).things.length * 20_000,
  async run(ctx) {
    const { manifest } = ctx.game;
    const { things, note } = thingsOf(manifest);
    if (!things.length)
      return unchecked(`the game has no things of its own to place on a level or in the arena${note}`);
    return withSession(ctx, {}, async (session) => {
      const { support } = session;
      if (!support) return unchecked(OLDER_SDK);
      const projects =
        manifest.capabilities.includes('editor.project') || things.some(({ canvas }) => canvas === 'arena');
      const missing = ['track', ...(projects ? ['project'] : [])].filter((name) => !support.includes(name));
      if (missing.length) return fail(`nothing can be placed and followed: the build lacks ${missing.join(', ')}`);
      await session.setMode('edit');
      const faults: string[] = [];
      for (const [index, kind] of things.entries()) {
        const fault = await faultOf(session, ctx.game, kind, `e_conf${index}`);
        if (fault) faults.push(`${kind.item.id}: ${fault}`);
      }
      if (faults.length) return fail(faults.join('; '));
      return pass(`${things.map(({ item }) => item.id).join(', ')}: placed, moved and undone${note}`);
    });
  },
};
