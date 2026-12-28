import type {
  DesignDoc,
  EditorCommand,
  Entity,
  EntityOverride,
  OverrideEntry,
  OverrideKey,
  Patch,
  Transaction,
  WorkingSet,
} from '@ogm/contracts';
import { applyPatches, enablePatches, type Patch as ImmerPatch } from 'immer';

import { canonical } from './canonical.js';
import type { Edits } from './fold.js';

enablePatches();

export type ReduceInput = {
  gameId: string;
  branchId: string;
  buildId: string;
  baseDoc: DesignDoc;
  baseDocs?: Readonly<Record<string, DesignDoc>>;
  txs: readonly Transaction[];
};

export class InvalidEntityCommandError extends Error {
  constructor(command: string) {
    super(`invalid ${command} arguments`);
    this.name = 'InvalidEntityCommandError';
  }
}

export class InvalidLogError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidLogError';
  }
}

function baseValue(doc: DesignDoc, control: string, target: string | 'global'): unknown {
  return target === 'global' ? doc.globals[control] : doc.entities[target]?.props[control];
}

function targets(command: Extract<EditorCommand, { op: 'set' | 'reset' }>): readonly (string | 'global')[] {
  return command.targets === 'global' ? ['global'] : command.targets;
}

/** What a thing itself holds, written by `entity.transform`: its place, `Thing` and the values of its card's fields. */
const OWN_RECORDS = ['pose', 'thing', 'data'] as const;
const OWN_PROPS: ReadonlySet<string> = new Set([...OWN_RECORDS, 'scale']);

type State = Edits & {
  /** Every control that ever had an entry, to find the entries of one thing. */
  controls: Set<string>;
  /** The edits a thing had when it was removed, for when it comes back. */
  beforeDelete: Map<string, EntityOverride | undefined>;
};

function recordOverride(
  { entries, entityOps, controls }: State,
  baseDoc: DesignDoc,
  tx: Transaction,
  command: Extract<EditorCommand, { op: 'set' | 'reset' }>,
): void {
  controls.add(command.control);
  for (const target of targets(command)) {
    const key = `${command.control}@${target}` as OverrideKey;
    if (command.op === 'reset') {
      delete entries[key];
      continue;
    }
    const created = entityOps[target];
    const original = baseValue(baseDoc, command.control, target);
    entries[key] = {
      key,
      controlId: command.control,
      targetId: target,
      value: command.value,
      /* A build may leave a control to the game's own default; undefined is not JSON, and the release hash refuses it. */
      baseValueAtEdit:
        (original === undefined && created?.kind === 'create' ? created.props[command.control] : original) ?? null,
      txId: tx.id,
      rev: tx.rev,
      status: 'carried',
    };
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function clearRecord(record: Record<string, unknown>): void {
  for (const key of Object.keys(record)) delete record[key];
}

function recordEntityOverride(
  { entityOps, beforeDelete }: State,
  baseDoc: DesignDoc,
  tx: Transaction,
  command: Extract<EditorCommand, { op: 'invoke' }>,
): void {
  if (command.command === 'entity.create') {
    const args = asRecord(command.args);
    const props = asRecord(args?.props);
    if (
      args === undefined ||
      typeof args.entityId !== 'string' ||
      typeof args.parent !== 'string' ||
      typeof args.prefab !== 'string' ||
      props === undefined
    ) {
      throw new InvalidEntityCommandError(command.command);
    }
    entityOps[args.entityId] = {
      kind: 'create',
      entityId: args.entityId,
      parent: args.parent,
      prefab: args.prefab,
      props,
      txId: tx.id,
    };
  } else if (command.command === 'entity.delete') {
    const args = asRecord(command.args);
    const entityIds =
      typeof args?.entityId === 'string' ? [args.entityId] : command.targets === undefined ? [] : command.targets;
    if (entityIds.length === 0) throw new InvalidEntityCommandError(command.command);
    for (const entityId of entityIds) {
      beforeDelete.set(entityId, entityOps[entityId]);
      entityOps[entityId] = { kind: 'delete', entityId, txId: tx.id };
    }
  } else if (command.command === 'entity.reset') {
    const args = asRecord(command.args);
    if (typeof args?.entityId !== 'string') throw new InvalidEntityCommandError(command.command);
    const previous = beforeDelete.get(args.entityId);
    if (baseDoc.entities[args.entityId] && previous) entityOps[args.entityId] = previous;
    else delete entityOps[args.entityId];
    beforeDelete.delete(args.entityId);
  } else if (command.command === 'entity.transform') {
    const args = asRecord(command.args);
    if (typeof args?.entityId !== 'string') return;
    const own = Object.fromEntries(
      OWN_RECORDS.map((key) => [key, asRecord(args[key])]).filter(([, value]) => value !== undefined),
    );
    if (Object.keys(own).length === 0) return;
    const baseEntity = baseDoc.entities[args.entityId];
    const previous = entityOps[args.entityId] ?? (baseEntity && createOf(args.entityId, baseEntity, tx));
    if (previous?.kind === 'create') {
      entityOps[args.entityId] = {
        ...previous,
        props: { ...previous.props, ...own, ...(Array.isArray(args.scale) ? { scale: args.scale } : {}) },
        txId: tx.id,
      };
    }
  }
}

type Thing = Pick<Entity, 'prefab' | 'level' | 'props'>;

function createOf(entityId: string, { prefab, level, props }: Thing, tx: Transaction) {
  return { kind: 'create' as const, entityId, parent: level, prefab, props, txId: tx.id };
}

function same(left: unknown, right: unknown): boolean {
  if (left === undefined || right === undefined) return left === right;
  return left === right || canonical(left) === canonical(right);
}

/** The entries of one thing that are shown, so without those that wait for a choice. */
const entriesOf = ({ entries, controls }: State, target: string): OverrideEntry[] =>
  [...controls]
    .flatMap((control) => entries[`${control}@${target}`] ?? [])
    .filter(({ status }) => status !== 'needs_choice');

/** The value of a control, or the whole thing, as the edits leave it. */
function shownAt(edits: State, baseDoc: DesignDoc, section: keyof DesignDoc, id: string): unknown {
  const { entityOps } = edits;
  if (section === 'globals') {
    const entry = entriesOf(edits, 'global').find(({ controlId }) => controlId === id);
    return entry ? entry.value : baseDoc.globals[id];
  }
  const op = entityOps[id];
  if (op?.kind === 'delete') return undefined;
  const thing = op ? { ...op, level: op.parent } : baseDoc.entities[id];
  if (!thing) return undefined;
  const props = { ...thing.props };
  for (const { controlId, value } of entriesOf(edits, id)) props[controlId] = value;
  return { prefab: thing.prefab, level: thing.level, props };
}

/** Records what the editor shows for a control. It needs no entry where it has its own value again. */
function keepValue(edits: State, baseDoc: DesignDoc, tx: Transaction, control: string, target: string, value: unknown) {
  const { entries, entityOps } = edits;
  const own = baseDoc.entities[target];
  const thing = entityOps[target] ?? (own && createOf(target, own, tx));
  const below = thing?.kind === 'create' ? thing.props[control] : baseValue(baseDoc, control, target);
  delete entries[`${control}@${target}`];
  if (same(below, value)) return;
  // A place, a name or a card's own values are no control, and no entry can leave a value out. The thing itself keeps both.
  if (thing?.kind === 'create' && (OWN_PROPS.has(control) || value === undefined)) {
    const props = { ...thing.props, [control]: value };
    if (value === undefined) delete props[control];
    entityOps[target] = { ...thing, props, txId: tx.id };
    if (own && own.prefab === thing.prefab && own.level === thing.parent && same(own.props, props))
      delete entityOps[target];
  } else if (value !== undefined) {
    const targets = target === 'global' ? ('global' as const) : [target];
    recordOverride(edits, baseDoc, tx, { op: 'set', control, targets, value });
  }
}

function keepThing(edits: State, baseDoc: DesignDoc, tx: Transaction, id: string, thing: Thing | undefined): void {
  const { entries, entityOps, beforeDelete } = edits;
  const current = shownAt(edits, baseDoc, 'entities', id) as Thing | undefined;
  if (!thing) {
    if (!current) return;
    beforeDelete.set(id, entityOps[id]);
    entityOps[id] = { kind: 'delete', entityId: id, txId: tx.id };
  } else if (current && current.prefab === thing.prefab && current.level === thing.level) {
    for (const control of new Set([...Object.keys(current.props), ...Object.keys(thing.props)]))
      if (!same(current.props[control], thing.props[control]))
        keepValue(edits, baseDoc, tx, control, id, thing.props[control]);
  } else {
    // It came back: with the edits it had when it was removed, if they give what the editor shows.
    const earlier = beforeDelete.get(id);
    if (earlier) entityOps[id] = earlier;
    else delete entityOps[id];
    const { prefab, level, props } = thing;
    if (same(shownAt(edits, baseDoc, 'entities', id), { prefab, level, props })) return;
    entityOps[id] = createOf(id, thing, tx);
    for (const { key, controlId, value } of entriesOf(edits, id))
      if (!same(value, props[controlId])) delete entries[key];
  }
}

/**
 * The patches are what the editor shows, so that is what a release ships. Commands mostly say the same, but Undo saves
 * none for a thing that was placed, moved or removed (#3864), and a merge only names its plan.
 */
function followPatches(edits: State, baseDoc: DesignDoc, tx: Transaction): void {
  const shown = { globals: new Map<string, unknown>(), entities: new Map<string, unknown>() };
  for (const patch of tx.patches) {
    const [section, id, ...path] = patch.path as ['globals' | 'entities', string, ...Patch['path']];
    if (id === undefined) continue;
    const values = shown[section];
    const before = values.has(id) ? values.get(id) : shownAt(edits, baseDoc, section, id);
    if (path.length === 0) values.set(id, patch.op === 'remove' ? undefined : patch.value);
    else if (asRecord(before)) values.set(id, applyPatches(before as object, [{ ...patch, path } as ImmerPatch]));
  }
  for (const [id, thing] of shown.entities) keepThing(edits, baseDoc, tx, id, thing as Thing | undefined);
  for (const [control, value] of shown.globals)
    if (!same(shownAt(edits, baseDoc, 'globals', control), value))
      keepValue(edits, baseDoc, tx, control, 'global', value);
}

/** A build switch leaves a value out of its patches that the new build does not allow, so it waits for a choice. */
function holdBack(entries: Edits['entries'], { patches }: Transaction): void {
  const shown = new Set(patches.map(({ path }) => path.join('/')));
  for (const entry of Object.values(entries)) {
    const thing = entry.targetId === 'global' ? 'globals' : `entities/${entry.targetId}/props`;
    if (!shown.has(`${thing}/${entry.controlId}`)) entry.status = 'needs_choice';
  }
}

export function reduce(input: ReduceInput): WorkingSet {
  const entries = {} as Record<OverrideKey, OverrideEntry>;
  const entityOps: Record<string, EntityOverride> = {};
  const beforeDelete = new Map<string, EntityOverride | undefined>();
  const edits: State = { entries, entityOps, controls: new Set(), beforeDelete };
  const beforeReset = new Map<
    string,
    { token: unknown; entity: EntityOverride | undefined; entries: OverrideEntry[] }
  >();
  const txs = [...input.txs].sort((left, right) => left.rev - right.rev);
  let previousRevision: number | undefined;

  for (const tx of txs) {
    if (tx.gameId !== input.gameId || tx.branchId !== input.branchId) {
      throw new InvalidLogError(`transaction ${tx.id} does not belong to ${input.gameId}/${input.branchId}`);
    }
    if (tx.rev === previousRevision) throw new InvalidLogError(`duplicate revision ${tx.rev}`);
    previousRevision = tx.rev;
    const transactionBase = input.baseDocs?.[tx.baseBuildId] ?? input.baseDoc;
    for (const command of tx.commands) {
      if (command.op === 'invoke') {
        if (command.command === 'build.switch') {
          clearRecord(entries);
          clearRecord(entityOps);
          beforeDelete.clear();
          beforeReset.clear();
        } else {
          const args = asRecord(command.args);
          const id = typeof args?.entityId === 'string' ? args.entityId : undefined;
          if (command.command === 'entity.reset' && id && !transactionBase.entities[id]) {
            beforeReset.set(id, {
              token: args?.resetToken,
              entity: entityOps[id],
              entries: Object.values(entries).filter((entry) => entry.targetId === id),
            });
          }
          if (command.command === 'entity.restore' && id) {
            const saved = beforeReset.get(id);
            if (!saved || typeof saved.token !== 'string' || args?.resetToken !== saved.token)
              throw new InvalidEntityCommandError(command.command);
            if (saved.entity) entityOps[id] = saved.entity;
            else delete entityOps[id];
            for (const entry of saved.entries) entries[entry.key] = entry;
            beforeReset.delete(id);
          }
          recordEntityOverride(edits, transactionBase, tx, command);
          if (command.command === 'entity.reset') {
            const args = asRecord(command.args);
            const entityId = typeof args?.entityId === 'string' ? args.entityId : undefined;
            if (entityId && !transactionBase.entities[entityId]) {
              for (const key of Object.keys(entries))
                if (key.endsWith(`@${entityId}`)) delete entries[key as OverrideKey];
            }
          }
        }
      } else {
        recordOverride(edits, transactionBase, tx, command);
      }
    }
    if (tx.commands.some((command) => command.op === 'invoke' && command.command === 'build.switch'))
      holdBack(entries, tx);
    // Patches made on another build's design say little about this one's values, but an undo has nothing else.
    if (tx.commands.length === 0 || tx.baseBuildId === input.buildId || input.baseDocs?.[tx.baseBuildId])
      followPatches(edits, transactionBase, tx);
  }

  return {
    gameId: input.gameId,
    branchId: input.branchId,
    buildId: input.buildId,
    headRev: txs.at(-1)?.rev ?? 0,
    entries,
    entityOps,
  };
}
