import {
  CONTROLLER_CONTROL,
  editorItems,
  thingOf,
  type ControlDecl,
  type DesignDoc,
  type GameManifest,
  type ReapplyReport,
} from '@ogm/contracts/browser';

import { conflictName } from '../../routes/game/merge/resolution';
import type { ReapplyAnswer } from './reapply-api';
import { manifestControls } from './manifest-controls';
import { isSame } from './settings/control-inputs';

export type ReapplyOption = {
  choice: ReapplyAnswer['choice'];
  /** Whose value it is. */
  name: 'Yours' | 'New' | 'Nearest allowed' | 'Allowed';
  /** The value as a person reads it. One that can't be said in a word has none. */
  text?: string;
  color?: string;
};
/** One setting the maker decides on. A value that many things share is one row with a key for each of them. */
export type ReapplyRow = {
  keys: string[];
  label: string;
  /** What has the setting, where that is not the whole game. */
  of?: string;
  options: ReapplyOption[];
};
/** The game as it runs, for the names, and the new build's own values under the maker's. */
export type ReapplyNames = { manifest: GameManifest | undefined; doc: DesignDoc };

const split = (key: string) => {
  const at = key.lastIndexOf('@');
  return { id: key.slice(0, at), target: key.slice(at + 1) };
};

/** What has to be decided before the new build opens, in the words of the editor. */
export function reapplyRows(
  { needsChoice, conflicts, renamed }: ReapplyReport,
  { manifest, doc }: ReapplyNames,
): ReapplyRow[] {
  const controls = [...(manifest ? manifestControls(manifest) : []), CONTROLLER_CONTROL];
  const controlOf = (key: string) => {
    const before = renamed.find(({ to }) => to === key)?.from;
    return controls.find(({ id }) => id === split(key).id || (before !== undefined && id === split(before).id));
  };
  const builderValue = (key: string) => {
    const { id, target } = split(key);
    return target === 'global' ? doc.globals[id] : doc.entities[target]?.props[id];
  };
  const found = [
    ...conflicts.map(({ key, mine, builder }) => ({
      ...{ key, values: [mine, builder] },
      options: [
        { choice: 'keep_mine', name: 'Yours', ...shown(controlOf(key), mine) },
        { choice: 'use_builder', name: 'New', ...shown(controlOf(key), builder) },
      ] satisfies ReapplyOption[],
    })),
    ...needsChoice.map(({ key, mine, allowed }) => {
      const builder = builderValue(key);
      const name = typeof mine === 'number' && typeof allowed === 'number' ? 'Nearest allowed' : 'Allowed';
      const news: ReapplyOption = { choice: 'discard', name: 'New', ...shown(controlOf(key), builder) };
      return {
        ...{ key, values: [allowed, builder] },
        /* Two buttons for the same value would be no choice. */
        options: isSame(allowed, builder)
          ? [news]
          : [{ choice: 'use_allowed', name, ...shown(controlOf(key), allowed) } satisfies ReapplyOption, news],
      };
    }),
  ];
  const rows = new Map<string, ReapplyRow>();
  for (const { key, values, options } of found) {
    const { id, target } = split(key);
    const control = controlOf(key);
    /* A setting of every goblin is in the report once for each goblin. */
    const alike = target === 'global' ? key : JSON.stringify([id, doc.entities[target]?.prefab, options, values]);
    const row = rows.get(alike);
    if (row) row.keys.push(key);
    else rows.set(alike, { keys: [key], label: control?.label ?? conflictName({ controlId: id, path: id }), options });
  }
  return [...rows.values()].map((row) => ({ ...row, of: holderOf(row.keys, { manifest, doc }) }));
}

/** "Goblin 2", the name its maker gave it, or "3 × Goblin". */
function holderOf(keys: readonly string[], { manifest, doc }: ReapplyNames): string | undefined {
  const { target } = split(keys[0]!);
  const entity = doc.entities[target];
  if (!entity) return undefined;
  const { prefab } = entity;
  const label =
    (manifest?.editorCategories ?? []).flatMap(editorItems).find(({ id }) => id === prefab)?.label ??
    manifest?.palette?.items.find((item) => item.prefab === prefab)?.label ??
    conflictName({ controlId: prefab.split(':').at(-1), path: prefab });
  if (keys.length > 1) return `${keys.length} × ${label}`;
  const alike = Object.values(doc.entities).filter((other) => other.prefab === prefab);
  return thingOf(entity).name ?? (alike.length > 1 ? `${label} ${alike.indexOf(entity) + 1}` : label);
}

/** A table, a curve or a picked asset has no short form, and a value of a setting nobody declares may be an id. */
function shown(control: ControlDecl | undefined, value: unknown): Pick<ReapplyOption, 'text' | 'color'> {
  const widget = control?.widget;
  if (typeof value === 'boolean') return { text: value ? 'On' : 'Off' };
  if (typeof value === 'number') return { text: `${value}${widget && 'unit' in widget ? (widget.unit ?? '') : ''}` };
  if (typeof value !== 'string' || !widget) return {};
  if (widget.kind === 'choice') return { text: widget.options.find((option) => option.value === value)?.label };
  if (widget.kind === 'asset') return { text: widget.names?.[value] };
  if (widget.kind === 'color') return { color: value };
  return widget.kind === 'text' ? { text: value || 'Empty' } : {};
}
