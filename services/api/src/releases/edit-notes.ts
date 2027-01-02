import { isDeepStrictEqual } from 'node:util';

import {
  controlDeclSchema,
  editorItems,
  withHostControls,
  type Build,
  type ChangeNote,
  type ControlDecl,
  type Patch,
  type Transaction,
} from '@ogm/contracts';
import { fold, reduce } from '@ogm/design-log';

import type { AppDeps } from '../app/types.js';
import type { BaseDocSource } from '../design/base-doc.js';
import { readTransactions } from '../design/store.js';

/** A value as the editor shows it, or undefined for one that has no short form, such as a map. */
function shown({ widget }: ControlDecl, value: unknown): string | undefined {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'number' && ['slider', 'count'].includes(widget.kind))
    return String(Number(value.toPrecision(12)));
  if (widget.kind === 'choice') return widget.options.find((option) => option.value === value)?.label;
  return undefined;
}

/**
 * What the edits after a released revision change for players, by the names the editor shows: the labels saved with them
 * are internal. An edit that was undone changes nothing, and what has no name in the editor is left out.
 */
export async function editNotes(
  deps: AppDeps,
  source: BaseDocSource,
  build: Pick<Build, 'id' | 'gameId' | 'branchId'>,
  releasedRev: number,
  /** Whether players have this build, so that the old values are the ones they know. */
  sameBuild: boolean,
): Promise<ChangeNote[]> {
  const { id: buildId, gameId, branchId } = build;
  const txs = readTransactions(deps.sqlite, branchId, -1, Number.MAX_SAFE_INTEGER);
  const edits = txs.filter(({ kind, rev }) => kind === 'manual' && rev > releasedRev);
  const [first] = edits;
  if (!first) return [];
  /* A build that can't be read names nothing. Publishing it reports that itself. */
  const files = await Promise.all([source.load(gameId, buildId), source.manifest(gameId, buildId)]).catch(() => null);
  if (!files) return [];
  const [baseDoc, manifest] = files;
  const design = (log: Transaction[]) => fold(baseDoc, reduce({ gameId, branchId, buildId, baseDoc, txs: log })).doc;
  const before = design(txs.filter(({ rev }) => rev < first.rev));
  const after = design(txs);

  const declared = controlDeclSchema.array().safeParse((manifest as Record<string, unknown>).controls ?? []);
  const controls = new Map(withHostControls(declared.data ?? []).map((control) => [control.id, control]));
  const cards = (manifest.editorCategories ?? []).filter(({ canvas }) => canvas === 'level').flatMap(editorItems);
  const things = new Map([
    ...manifest.palette.items.map(({ prefab, label }) => [prefab, label] as const),
    ...cards.map(({ id, label }) => [id, label] as const),
  ]);
  /** The name of a setting whose value changed. A build may leave a setting to the game's own default. */
  const setting = (id: string, was: Record<string, unknown>, is: Record<string, unknown>) => {
    const control = controls.get(id);
    const [old, now] = [was, is].map((values) => (values[id] === undefined ? control?.default : values[id]));
    if (!control || isDeepStrictEqual(old, now)) return undefined;
    const [from, to] = [shown(control, old), shown(control, now)];
    if (from === undefined || to === undefined) return control.label;
    return `${control.label}: ${sameBuild ? `${from} → ` : ''}${to}`;
  };
  const textFor = ([root, id, , prop]: Patch['path']): string | undefined => {
    if (root === 'globals') return setting(String(id), before.globals, after.globals);
    const [was, is] = [before, after].map(({ entities }) => entities[String(id)]);
    if (was && is && prop !== 'pose' && prop !== 'scale') return setting(String(prop), was.props, is.props);
    const thing = things.get((is ?? was)?.prefab ?? '');
    if (!thing || (was && is && isDeepStrictEqual(was.props[prop!], is.props[prop!]))) return undefined;
    return `${!was ? 'Placed' : is ? 'Moved' : 'Removed'} ${thing}`;
  };
  return edits.flatMap(({ id: txId, patches }) =>
    patches.flatMap(({ path }) => {
      const text = textFor(path);
      return text ? [{ txId, kind: 'change' as const, text }] : [];
    }),
  );
}
