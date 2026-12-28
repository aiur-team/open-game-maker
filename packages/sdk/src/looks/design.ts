import type { Patch } from '@ogm/contracts/bridge';
import type { ControlDecl } from '@ogm/contracts/game';
import { looksSchema, type LookKind, type Looks } from '@ogm/contracts/looks';

type StoredDesign = { doc: unknown; patches: Patch[] };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function looksControl(controls: readonly ControlDecl[]): { id: string; kinds: LookKind[] } | undefined {
  for (const { id, widget } of controls) if (widget.kind === 'looks') return { id, kinds: widget.kinds };
  return undefined;
}

export const looksKinds = (controls: readonly ControlDecl[]): LookKind[] => looksControl(controls)?.kinds ?? [];

/**
 * Takes the colours of the figures out of a stored design. The SDK draws them, so the game never sees them and its
 * schema need not know them. `only` says that the edit changed nothing else.
 */
export function takeLooks<T extends StoredDesign>(
  controls: readonly ControlDecl[],
  stored: T,
): { stored: T; looks: Looks; only: boolean } {
  const control = looksControl(controls);
  if (!control) return { stored, looks: {}, only: false };
  const without = (globals: unknown) => {
    if (!isRecord(globals) || !(control.id in globals)) return globals;
    return Object.fromEntries(Object.entries(globals).filter(([id]) => id !== control.id));
  };
  const { doc } = stored;
  const value = isRecord(doc) && isRecord(doc.globals) ? doc.globals[control.id] : undefined;
  const patches = stored.patches
    .filter(({ path }) => path[0] !== 'globals' || path[1] !== control.id)
    .map((patch) =>
      patch.path.length === 1 && patch.path[0] === 'globals' && 'value' in patch
        ? { ...patch, value: without(patch.value) }
        : patch,
    );
  return {
    stored: { ...stored, doc: isRecord(doc) ? { ...doc, globals: without(doc.globals) } : doc, patches },
    looks: looksSchema.safeParse(value).data ?? {},
    only: stored.patches.length > 0 && patches.length === 0,
  };
}
