import type { ComponentType, ReactNode } from 'react';

import {
  editorSubcategories,
  type ControlDecl,
  type EditorCategory,
  type EditorSubcategory,
} from '@ogm/contracts/browser';

import type { EditorThing } from './context';

type Kind<K extends EditorSubcategory['kind']> = Extract<EditorSubcategory, { kind: K }>;

/** What a panel is given: the open category and its open chip. A group's open child, never the group itself. */
export type EditorPanelProps<K extends EditorSubcategory['kind']> = {
  category: EditorCategory;
  subcategory: Kind<K>;
};

/**
 * The places in the editor that other modules fill. Add `features/editor/slots/<slot>.tsx` with a default export of the
 * type below and the shell draws it instead of its stand-in; nothing here changes. Every slot reads the rest of the
 * editor with `useEditorShell()`.
 */
export type EditorSlots = {
  /** The tool nav's buttons. The shell draws its frame, its collapse button and the orb with the active tool. */
  tools: ComponentType;
  /** Cards to place. */
  assets: ComponentType<EditorPanelProps<'assets'>>;
  /** The map scenes, their pool and their drafts. */
  scenes: ComponentType<EditorPanelProps<'scenes'>>;
  /** One picked card and its stats, sent to the running game. */
  test: ComponentType<EditorPanelProps<'test'>>;
  /** The game's own settings and actions. */
  controls: ComponentType<EditorPanelProps<'controls'>>;
  /** A `controls` chip made of music or effects slots. */
  sound: ComponentType<EditorPanelProps<'controls'>>;
  /** A `controls` chip with the texts of the game. */
  words: ComponentType<EditorPanelProps<'controls'>>;
  /** The light, camera and filters of the game. */
  look: ComponentType<EditorPanelProps<'look'>>;
  /** The gear: the category's settings. */
  /** `grid` is Snap and Grid of a category with a canvas. */
  settings: ComponentType<{ category: EditorCategory; grid?: ReactNode }>;
  /** The gear while a map scene is open. Without it the gear always shows the category's settings. */
  sceneSettings: ComponentType<{ category: EditorCategory; scene: string }>;
  /** The picked thing: in the panel's place on phones, under the cards on desktop. */
  properties: ComponentType<{ category: EditorCategory; thing: EditorThing }>;
  /** Over the running game and under the navs. `canvas.<name>.tsx` adds a layer; `canvas.tsx` replaces today's. */
  canvas: ComponentType;
};

type SlotModule = { default: ComponentType };
type Filled = Partial<EditorSlots> & { layers?: readonly ComponentType[] };

/** Reads the slot modules by file name. */
export function collectSlots(modules: Record<string, SlotModule>): Filled {
  const filled: Record<string, ComponentType> = {};
  const layers: ComponentType[] = [];
  for (const [path, module] of Object.entries(modules).sort(([left], [right]) => left.localeCompare(right))) {
    const name = path.slice(path.lastIndexOf('/') + 1, -'.tsx'.length);
    if (!module.default) throw new Error(`${path} must default-export its slot`);
    if (name.startsWith('canvas.')) layers.push(module.default);
    else filled[name] = module.default;
  }
  return { ...(filled as Partial<EditorSlots>), layers };
}

/** The slots other modules fill, by directory scan. The type is a cast for Vitest's sake: `app/file-scans.test.ts`. */
export const editorSlots = collectSlots(
  import.meta.glob(['../slots/*.tsx', '!../slots/*.test.tsx'], { eager: true }) as Record<string, SlotModule>,
);

/** The slot that draws a chip: its kind, except that a list of music or effects slots is `sound` and one of texts `words`. */
export function panelSlot(
  subcategory: Exclude<EditorSubcategory, { kind: 'group' }>,
  controls: readonly ControlDecl[],
): 'assets' | 'scenes' | 'test' | 'controls' | 'sound' | 'words' | 'look' {
  if (subcategory.kind !== 'controls') return subcategory.kind;
  const picksSound = ({ widget }: ControlDecl) =>
    widget.kind === 'asset' && (widget.assetKind === 'music' || widget.assetKind === 'sfx');
  const own = controls.filter(({ id }) => subcategory.controls.includes(id));
  if (own.some(({ widget }) => widget.kind === 'lines')) return 'words';
  return own.some(picksSound) ? 'sound' : 'controls';
}

/**
 * The places these categories use that no module fills yet. A stand-in there is for building the other places, so a game
 * opens in this shell only when there are none (`usesEditorShell`).
 */
export function unfilledSlots(
  categories: readonly EditorCategory[],
  controls: readonly ControlDecl[],
  slots: Partial<EditorSlots> = editorSlots,
): (keyof EditorSlots)[] {
  const used = new Set<keyof EditorSlots>();
  for (const category of categories) {
    if (category.canvas) used.add('tools').add('properties');
    if (category.settings) used.add('settings');
    for (const subcategory of editorSubcategories(category)) used.add(panelSlot(subcategory, controls));
  }
  return [...used].filter((slot) => !slots[slot]);
}
