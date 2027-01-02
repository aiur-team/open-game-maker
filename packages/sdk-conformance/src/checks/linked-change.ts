import type { Patch } from '@ogm/contracts/bridge';
import type { ControlDecl } from '@ogm/contracts/game';
import { linkedChanges } from '@ogm/design-log';

import { getPointer, setPointer } from '../json.js';

/** The changed design, its patches, and the controls that moved, the one that was asked for among them. */
export type LinkedChange<T> = { doc: T; patches: Patch[]; moved: ControlDecl[] };

/** What the editor sends when `control` gets `value` at `pointer`: that value and every other one it moves (`below`). */
export function linkedChange<T>(
  controls: readonly ControlDecl[],
  control: ControlDecl,
  pointer: string,
  design: T,
  value: unknown,
): LinkedChange<T> {
  const owner = pointer.slice(0, -control.path.length);
  const pointerOf = (other: ControlDecl) => (other.scope === 'global' ? other.path : `${owner}${other.path}`);
  /* A control of another thing has no value under this one. */
  const reachable = controls.filter(({ scope }) => scope === 'global' || control.scope !== 'global');
  const byId = new Map(reachable.map((other) => [other.id, other]));
  const valueOf = (id: string) => getPointer(design, pointerOf(byId.get(id)!));
  let doc = design;
  const changes = Object.entries(linkedChanges(reachable, valueOf, { [control.id]: value }));
  const patches = changes.map(([id, next]) => {
    const changed = setPointer(doc, pointerOf(byId.get(id)!), next);
    doc = changed.doc;
    return changed.patch;
  });
  return { doc, patches, moved: changes.map(([id]) => byId.get(id)!) };
}
