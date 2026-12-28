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
 * Takes the colours of the figures and the light of the scenes out of a stored design. The SDK draws them, so the game
 * never sees them and its schema need not know them. `only` says that the edit changed nothing else.
 */
export function takeLooks<T extends StoredDesign>(
  controls: readonly ControlDecl[],
  stored: T,
): { stored: T; looks: Looks; lights: Record<string, unknown>; only: boolean } {
  const colours = looksControl(controls)?.id;
  const light = controls.find(({ widget }) => widget.kind === 'hd2d')?.id;
  const taken = new Set([colours, light].filter((id) => id !== undefined));
  if (!taken.size) return { stored, looks: {}, lights: {}, only: false };
  const without = (globals: unknown) =>
    isRecord(globals) ? Object.fromEntries(Object.entries(globals).filter(([id]) => !taken.has(id))) : globals;
  const { doc } = stored;
  const globals = isRecord(doc) && isRecord(doc.globals) ? doc.globals : {};
  const valueOf = (id: string | undefined) => (id === undefined ? undefined : globals[id]);
  const patches = stored.patches
    .filter(({ path }) => path[0] !== 'globals' || !taken.has(String(path[1])))
    .map((patch) =>
      patch.path.length === 1 && patch.path[0] === 'globals' && 'value' in patch
        ? { ...patch, value: without(patch.value) }
        : patch,
    );
  const lights = valueOf(light);
  return {
    stored: { ...stored, doc: isRecord(doc) ? { ...doc, globals: without(doc.globals) } : doc, patches },
    looks: looksSchema.safeParse(valueOf(colours)).data ?? {},
    lights: isRecord(lights) ? lights : {},
    only: stored.patches.length > 0 && patches.length === 0,
  };
}
