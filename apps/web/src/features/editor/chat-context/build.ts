import {
  ContextToken,
  ContextValue,
  EditorContext,
  editorItems,
  editorSubcategories,
  fitContext,
  type ArenaPlacement,
  type ControlDecl,
  type DesignDoc,
  type EditorContextStep,
  type SceneDoc,
} from '@ogm/contracts/browser';

import type { ContextPart } from '../../build-chat/context-draft';
import { controlContext } from '../control-context';
import { parseCell, pieceOf, tileAt } from '../map/edit';
import { assetName } from '../map/pack';
import { panelChanges } from '../panel-changes';
import { isLocal } from '../session-history';
import type { EditStep } from '../session-steps';
import type { EditorShell } from '../shell';
import { cardLabel } from '../tools/placed-things';
import type { Point, PointArea } from '../point/point-store';
import type { PlayRecord } from './use-play-record';

type Selected = NonNullable<EditorContext['selected']>[number];
type Changed = NonNullable<EditorContext['changed']>[number];
type Step = Omit<EditorContextStep, 's' | 'times'>;
/** A step on the open map scene, which has a history of its own. */
export type SceneStep = { at: number; how: EditStep['how']; id?: string };

export type ContextSource = {
  shell: EditorShell;
  selection: readonly string[];
  /** The map scene that is open on the canvas. */
  map?: SceneDoc;
  sceneSteps: readonly SceneStep[];
  changed: readonly Changed[];
  play?: PlayRecord;
  /** What is pointed at in the running game (#4467). */
  pointing?: { points: readonly Point[]; area?: PointArea };
};

/** A change is recent for this long. */
export const RECENT_MS = 120_000;
const seconds = (ms: number) => Math.min(86_400, Math.max(0, Math.round(ms / 1000)));
const isToken = (text: unknown): text is string => ContextToken.safeParse(text).success;
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A value without the words in it. `isOption` says that a string is one the game declares, not one somebody typed. */
function toValue(value: unknown, isOption: boolean): ContextValue {
  if (typeof value === 'number') return Number.isFinite(value) ? Number(value.toPrecision(12)) : null;
  if (typeof value === 'boolean') return value;
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return { list: value.length };
  if (isObject(value)) return isToken(value.id) ? value.id : { list: Object.keys(value).length };
  const text = String(value);
  return isOption && ContextValue.safeParse(text).success ? text : { text: text.length };
}
const isDeclared = (control: ControlDecl | undefined) => control !== undefined && control.widget.kind !== 'text';

/** What the game itself calls a kind of thing. Never a name that a person typed. */
export function kindName(shell: EditorShell, kind: string): string | undefined {
  const { categories, editor } = shell;
  const art = kind.replace(/^scenery:/u, '');
  return (
    cardLabel(shell, kind) ??
    categories.flatMap(editorItems).find(({ asset }) => asset === art)?.label ??
    editor.manifest.palette?.items.find(({ prefab }) => prefab === kind)?.label ??
    (/^t[1-3]:/u.test(art) ? assetName(art) : undefined)
  );
}

/** What the game declares of a placed thing, with the numbers set on it: the arena's layout is nowhere but here. */
function valuesOf({ categories }: EditorShell, { enemy, data }: ArenaPlacement): Selected['values'] {
  if (!isObject(data)) return undefined;
  const chips = categories.flatMap(editorSubcategories).filter((chip) => chip.kind === 'assets');
  const chip = chips.find(({ id, items }) => id === enemy || items?.some((item) => item.id === enemy));
  const own = chip?.items?.find(({ id }) => id === enemy)?.data;
  const values = Object.entries(data).flatMap(([key, value]) => {
    if (!isToken(key) || (typeof value === 'object' && value !== null)) return [];
    const isOption = own?.[key] === value || chip?.fields?.some(({ id, kind }) => id === key && kind === 'choice');
    return [[key, toValue(value, isOption ?? false)] as const];
  });
  return values.length ? Object.fromEntries(values) : undefined;
}

function selectedThings({ shell, selection, map }: ContextSource): Omit<Selected, 'mark'>[] {
  const { arena, session } = shell.editor;
  const round = (position: readonly number[]) =>
    position.map((value) => Math.round(value * 100) / 100) as [number, number, number];
  return selection.flatMap((id): Omit<Selected, 'mark'>[] => {
    if (map) {
      const ref = pieceOf(map, id);
      const kind = ref && tileAt(map, ref)?.asset;
      if (!ref || !kind) return [];
      const { x, y } = parseCell(ref.cell);
      return [{ canvas: 'scene', id, kind, at: round([x, y, 0]) }];
    }
    if (arena?.active) {
      const thing = arena.layout.find((placed) => placed.id === id);
      if (!thing) return [];
      const kind = thing.asset ?? thing.enemy;
      return [{ canvas: 'arena', id, kind, at: round(thing.position), values: valuesOf(shell, thing) }];
    }
    const entity = session.doc.entities[id];
    if (!entity) return [];
    const pose = entity.props.pose as { position?: number[] } | undefined;
    return [{ canvas: 'level', id, kind: entity.prefab, ...(pose?.position ? { at: round(pose.position) } : {}) }];
  });
}

/** Every setting that differs from the game's own value. */
export function changedValues({
  controls,
  editor,
}: Pick<EditorShell, 'controls'> & {
  editor: Pick<EditorShell['editor'], 'session' | 'defaults' | 'propertyDefaults' | 'overrideKeys'>;
}): Changed[] {
  const { session, defaults, propertyDefaults, overrideKeys } = editor;
  if (!defaults) return [];
  const { changed } = panelChanges({
    controls,
    doc: session.doc,
    shipped: defaults,
    propertyBaseline: propertyDefaults ?? defaults,
    overrideKeys,
    selectedIds: [],
  });
  return changed.flatMap(({ context, values, effectiveBaseValues = {}, structural }): Changed[] => {
    const { control, prefab } = context;
    const of = (from: unknown, to: unknown, target?: string): Changed => {
      const isOption = isDeclared(control);
      const place = target === undefined ? {} : { target };
      return { control: control.id, ...place, from: toValue(from, isOption), to: toValue(to, isOption) };
    };
    if (structural) {
      const own = Object.values(defaults.entities).filter((entity) => entity.prefab === structural.prefab);
      return [of(own.length, values[0]?.value, structural.prefab)];
    }
    const differing = values.flatMap(({ targets, value }) => {
      const target = targets === 'global' ? undefined : targets[0]!;
      const from = effectiveBaseValues[`${control.id}@${target ?? 'global'}`];
      return JSON.stringify(from) === JSON.stringify(value) ? [] : [{ from, value, target }];
    });
    /* A setting of a whole kind is one change, however many of them stand in the level. */
    const [first] = differing;
    if (control.scope === 'prefab') return first ? [of(first.from, first.value, prefab)] : [];
    return differing.map(({ from, value, target }) => of(from, value, target));
  });
}

/** What one step changed. An undone one is told from what it was to what it is again. */
function stepParts({ how, entry }: EditStep, controls: readonly ControlDecl[]): Step[] {
  const isBack = how === 'undo';
  const told = (did: Step['did'], rest: Omit<Step, 'did'>): Step => ({ did: how === 'normal' ? did : how, ...rest });
  if (isLocal(entry)) {
    const [before, after] = isBack ? [entry.after, entry.before] : [entry.before, entry.after];
    return Array.isArray(before) && Array.isArray(after) ? layoutParts(before, after, told) : [];
  }
  const first = entry.beforeDoc ?? entry.strictBefore;
  const [before, after] = isBack ? [entry.doc, first] : [first, entry.doc];
  const parts = entry.commands.flatMap((command): Step[] => {
    if (command.op === 'invoke') {
      const id = isObject(command.args) ? command.args.entityId : undefined;
      if (!isToken(id)) return [];
      const kind = (before?.entities[id] ?? after?.entities[id])?.prefab;
      const did = { 'entity.create': 'place', 'entity.delete': 'remove', 'entity.transform': 'move' } as const;
      return [told(did[command.command as keyof typeof did] ?? 'edit', { id, kind })];
    }
    const control = controls.find(({ id }) => id === command.control);
    const target = command.targets === 'global' ? undefined : command.targets[0];
    const read = (doc: DesignDoc | undefined) => {
      if (!doc) return undefined;
      const entity = target === undefined ? undefined : doc.entities[target];
      if (!control) return target === undefined ? doc.globals[command.control] : entity?.props[command.control];
      return controlContext({ ...control, scope: target === undefined ? 'global' : 'instance' }, doc, entity)?.value;
    };
    const isOption = isDeclared(control);
    const values = { from: toValue(read(before), isOption), to: toValue(read(after), isOption) };
    const kind = target === undefined ? undefined : after?.entities[target]?.prefab;
    const only = command.targets.length === 1 && target !== undefined ? { id: target } : {};
    return [told(command.op, { control: command.control, ...only, kind, ...values })];
  });
  return isBack ? parts.reverse() : parts;
}

function layoutParts(
  before: readonly ArenaPlacement[],
  after: readonly ArenaPlacement[],
  told: (did: Step['did'], rest: Omit<Step, 'did'>) => Step,
): Step[] {
  const of = ({ id, enemy, asset }: ArenaPlacement) => ({ id, kind: asset ?? enemy });
  const old = new Map(before.map((thing) => [thing.id, thing]));
  const stays = new Set(after.map(({ id }) => id));
  return [
    ...before.filter(({ id }) => !stays.has(id)).map((thing) => told('remove', of(thing))),
    ...after.flatMap((thing) => {
      const was = old.get(thing.id);
      if (!was) return [told('place', of(thing))];
      if (JSON.stringify(was) === JSON.stringify(thing)) return [];
      const isMoved = JSON.stringify(was.data) === JSON.stringify(thing.data);
      return [told(isMoved ? 'move' : 'edit', of(thing))];
    }),
  ];
}

/** The steps of the last two minutes, the newest first. The same again and again is one, from its first value to its last. */
function recentSteps({ shell, sceneSteps }: ContextSource, now: number): EditorContextStep[] {
  const steps = [
    ...(shell.editor.session.steps ?? []).map((step) => ({ at: step.at, parts: stepParts(step, shell.controls) })),
    ...sceneSteps.map(({ at, how, id }) => ({ at, parts: [{ did: how === 'normal' ? 'edit' : how, id } as Step] })),
  ]
    .filter(({ at }) => now - at < RECENT_MS)
    .reverse()
    .sort((left, right) => right.at - left.at);
  const recent: EditorContextStep[] = [];
  for (const { at, parts } of steps)
    for (const part of [...parts].reverse()) {
      if ([part.id, part.kind, part.control].some((id) => id !== undefined && !isToken(id))) continue;
      const last = recent.at(-1);
      if (
        last &&
        last.did === part.did &&
        last.id === part.id &&
        last.control === part.control &&
        last.kind === part.kind
      )
        Object.assign(last, { from: part.from, times: (last.times ?? 1) + 1 });
      else recent.push({ s: seconds(now - at), ...part });
    }
  return recent;
}

function playFacts({ play }: ContextSource): EditorContext['play'] {
  if (!play) return undefined;
  const { runs, won, lost, lostTo, longest, layout } = play;
  const things = new Map<string, number>();
  for (const { asset, enemy } of layout) {
    const kind = asset ?? enemy;
    if (isToken(kind)) things.set(kind, (things.get(kind) ?? 0) + 1);
  }
  return {
    ...{ canvas: 'arena', runs, won, lost, longest: seconds(longest) },
    ...(Object.keys(lostTo).length ? { lostTo } : {}),
    ...(things.size ? { things: Object.fromEntries(things) } : {}),
  };
}

/** The parts a message can carry, before they are cut to size. */
export function contextParts(source: ContextSource, now: number) {
  const things = selectedThings(source);
  const selected = things.filter(({ id, kind }) => isToken(id) && isToken(kind));
  const changed = source.changed.filter(({ control, target }) => isToken(control) && (!target || isToken(target)));
  const unsaid = things.length - selected.length + source.changed.length - changed.length;
  return { selected, changed, recent: recentSteps(source, now), play: playFacts(source), unsaid };
}

/** What the editor has open now, as a message says it. */
export function buildContext(source: ContextSource, now: number, without: ReadonlySet<ContextPart>): EditorContext {
  const { shell } = source;
  const { category, controls, playing, scene, sessionStore, subcategory } = shell;
  const { headRev, buildId } = sessionStore.getState();
  const parts = contextParts(source, now);
  /* Pointing is the later, clearer act: its numbers are the ones the words use, and "this" is what was pointed at. */
  const { points = [], area } = source.pointing ?? {};
  const pointed = points.map((point, index) => {
    const { name, at, ...said } = point;
    void [name, at]; // the game's words go in `names`, never beside an id; the time only picks the sentence
    return { mark: index + 1, ...said };
  });
  const chosen = without.has('selected') || points.length ? [] : parts.selected;
  const selected = chosen.map((thing, index) => ({ mark: index + 1, ...thing }));
  const [changed, recent] = without.has('changes') ? [[], []] : [parts.changed, parts.recent];
  const play = without.has('play') ? undefined : parts.play;
  const names: Record<string, string> = {};
  const name = (id: string | undefined, label: string | undefined) => {
    if (id !== undefined && label?.trim()) names[id] = label.trim().slice(0, 40);
  };
  const kinds = [
    ...selected.map(({ kind }) => kind),
    ...changed.map(({ target }) => target),
    ...recent.map(({ kind }) => kind),
    ...Object.keys({ ...play?.things, ...play?.lostTo }),
  ];
  for (const kind of kinds) if (kind) name(kind, kindName(shell, kind));
  for (const point of points) if ('kind' in point) name(point.kind, point.name ?? kindName(shell, point.kind));
  for (const { control } of [...changed, ...recent]) name(control, controls.find(({ id }) => id === control)?.label);
  const panel = EditorContext.shape.panel.safeParse([category?.id, subcategory?.id].filter(Boolean).join('/')).data;
  return fitContext({
    ...{ v: 1, rev: headRev, build: buildId, mode: playing ? 'play' : 'edit', panel },
    scene: source.map ? EditorContext.shape.scene.safeParse(scene).data : undefined,
    ...{ selected, changed, recent, play, names },
    ...(pointed.length ? { pointed, area: area && { screen: area.screen, inside: area.inside } } : {}),
    clipped: parts.unsaid || undefined,
  });
}
