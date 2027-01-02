import type { Patch } from './bridge.js';
import type { ControlDecl } from './game-editor.js';

/**
 * The layout of the on-screen controls that a game gives every player (core #3402). The maker sets it in the game's
 * editor with the same designer a player has, and it is kept with the game's other settings. The host owns it: every
 * game has it without declaring it, and no game ever receives it. `null` shows the controls the game declares.
 */
export const CONTROLLER_CONTROL: ControlDecl = {
  id: 'host.controller',
  label: 'Controls',
  scope: 'global',
  path: '/globals/host.controller',
  widget: { kind: 'controller' },
  default: null,
};

/** The controls a game declares and the host's own, for whatever checks, names or carries over a design's values. */
export function withHostControls(declared: readonly ControlDecl[]): ControlDecl[] {
  return [...declared.filter(({ id }) => id !== CONTROLLER_CONTROL.id), CONTROLLER_CONTROL];
}

type Design = { doc: unknown; patches: Patch[] };
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** The design as the game gets it, whose own schema may allow no value it does not know. */
export function withoutHostValues<T extends Design>(design: T): T {
  const { id } = CONTROLLER_CONTROL;
  const without = (values: unknown) =>
    isRecord(values) && id in values
      ? Object.fromEntries(Object.entries(values).filter(([key]) => key !== id))
      : values;
  const patches = design.patches.flatMap((patch): Patch[] => {
    const [root, control] = patch.path;
    if (root !== 'globals') return [patch];
    if (patch.path.length === 1) return ['value' in patch ? { ...patch, value: without(patch.value) } : patch];
    return control === id ? [] : [patch];
  });
  const doc = isRecord(design.doc) ? { ...design.doc, globals: without(design.doc.globals) } : design.doc;
  return { ...design, doc, patches };
}
