import {
  controlDeclSchema,
  editorCategoriesSchema,
  editorDeclSchema,
  type ControlDecl,
  type EditorCategory,
  type EditorDecl,
  type EditorSubcategory,
} from '@ogm/contracts/browser';

/** The ways a creator holds the editor. The approved boards are drawn at all of these sizes but the iPad's. */
export const EDITOR_SIZES = [
  { id: 'phone', width: 390, height: 844, touch: true },
  { id: 'sideways', width: 844, height: 390, touch: true },
  { id: 'ipad', width: 1180, height: 820, touch: true },
  { id: 'desktop', width: 1440, height: 900, touch: false },
] as const;
export type EditorSize = (typeof EDITOR_SIZES)[number];

export type EditorRow = {
  size: string;
  /** Where in the editor, such as "Sound > Music". */
  place: string;
  step: string;
  status: 'passed' | 'failed' | 'not covered';
  /** Always there unless the step passed. */
  reason?: string;
  shots?: string[];
};

/** What the editor is still to get, each with its ticket. The check says so until it has a step for it. */
export const TO_COME = [['lock a placed thing', 4440]] as const;

type Chip = Exclude<EditorSubcategory, { kind: 'group' }>;
export type EditorPlace = {
  category: EditorCategory;
  /** The chips to press, a group first. Empty for the gear. */
  chips: string[];
  label: string;
  kind: 'assets' | 'scenes' | 'test' | 'controls' | 'sound' | 'gear';
  chip?: Chip;
  controls: ControlDecl[];
  /** Buttons that run the game's own actions. Some erase saves, so the check names them and never presses them. */
  actions: string[];
};

const isSound = ({ widget }: ControlDecl) =>
  widget.kind === 'asset' && (widget.assetKind === 'music' || widget.assetKind === 'sfx');

/** The game's name, its categories and its controls, from the manifest the running game sends. */
export function editorManifest(value: unknown) {
  const manifest = (value ?? {}) as Record<string, unknown>;
  const categories = editorCategoriesSchema.safeParse(manifest.editorCategories ?? []);
  if (!categories.success) {
    const [issue] = categories.error.issues;
    throw new Error(`the contract refuses the game's editorCategories: ${issue?.path.join('.')} ${issue?.message}`);
  }
  const controls = (Array.isArray(manifest.controls) ? manifest.controls : []).flatMap((entry) => {
    const parsed = controlDeclSchema.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  });
  /* The games host drops a declaration that is wrong, and the editor then shows none of it. */
  const editor: EditorDecl = editorDeclSchema.safeParse(manifest.editor ?? {}).data ?? {};
  return { title: String(manifest.title ?? ''), categories: categories.data, controls, editor };
}
export type EditorManifest = ReturnType<typeof editorManifest>;

/** Every place the game declares: each category's chips in order, a group's chips one by one, then its gear. */
export function editorPlaces(categories: readonly EditorCategory[], controls: readonly ControlDecl[]): EditorPlace[] {
  const named = (ids: readonly string[]) => ids.flatMap((id) => controls.find((control) => control.id === id) ?? []);
  return categories.flatMap((category) => {
    const place = (chip: Chip, group?: string): EditorPlace => {
      const list = chip.kind === 'controls' || chip.kind === 'look' ? chip : undefined;
      const own = named(list?.controls ?? []);
      return {
        category,
        chips: [...(group ? [group] : []), chip.label],
        label: [category.label, group, chip.label].filter(Boolean).join(' > '),
        kind: own.some(isSound) ? 'sound' : chip.kind === 'look' ? 'controls' : chip.kind,
        chip,
        controls: own,
        actions: (list?.actions ?? []).map(({ label }) => label),
      };
    };
    const chips = category.subcategories.flatMap((entry) =>
      entry.kind === 'group' ? entry.subcategories.map((chip) => place(chip, entry.label)) : [place(entry)],
    );
    if (!category.settings && !category.canvas) return chips;
    const gear: EditorPlace = {
      category,
      chips: [],
      label: `${category.label} > Settings`,
      kind: 'gear',
      controls: named(category.settings?.controls ?? []),
      actions: (category.settings?.actions ?? []).map(({ label }) => label),
    };
    return [...chips, gear];
  });
}

/** The chips next to an open place, as the game's manifest names them. */
export function declaredChips({ category, chips }: EditorPlace): string[] {
  const [group, inside] = chips;
  const entry = inside && category.subcategories.find(({ kind, label }) => kind === 'group' && label === group);
  const row = entry && entry.kind === 'group' ? entry.subcategories : category.subcategories;
  return row.map(({ label }) => label);
}

/**
 * What the chips on the screen say. The editor must show what the game declares: anything else is its fault. A chip
 * that only the board has is the game's to declare.
 */
export function compareChips(shown: readonly string[], declared: readonly string[], drawn: readonly string[]) {
  const names = (chips: readonly string[]) => chips.join(', ') || 'none';
  const missing = drawn.filter((chip) => !declared.includes(chip));
  return {
    fault: same(shown, declared) ? undefined : `it has ${names(shown)}; the game declares ${names(declared)}`,
    gap: missing.length
      ? `the game's manifest doesn't declare ${names(missing)} yet (its-everdred/open-games#2089)`
      : undefined,
  };
}

type Doc = { globals?: Record<string, unknown>; entities?: Record<string, { props?: Record<string, unknown> }> };
export type SetCommand = { op: string; control: string; targets: 'global' | string[]; value?: unknown };

export const same = (left: unknown, right: unknown) => stable(left) === stable(right);
/** JSON with sorted keys, so the same value written in another order is still the same. */
function stable(value: unknown): string {
  return (
    JSON.stringify(value, (_, entry: unknown) =>
      entry && typeof entry === 'object' && !Array.isArray(entry)
        ? Object.fromEntries(Object.entries(entry).sort(([a], [b]) => (a < b ? -1 : 1)))
        : entry,
    ) ?? 'undefined'
  );
}

/** What a design holds for a control, one value per target. A control nobody changed holds nothing: `undefined`. */
export function heldBy(doc: unknown, { control, targets }: Pick<SetCommand, 'control' | 'targets'>): unknown[] {
  const { globals, entities } = (doc ?? {}) as Doc;
  return targets === 'global'
    ? [globals?.[control]]
    : targets.map((id) => (entities?.[id] as { props?: Record<string, unknown> } | undefined)?.props?.[control]);
}

export const holds = (doc: unknown, command: SetCommand) =>
  heldBy(doc, command).every((value) => same(value, command.value));

/** Where along a slider to drag so its value certainly changes: a quarter of the way on, or back when near the end. */
export function dragTarget(min: number, max: number, current: number): number {
  const at = max > min ? (current - min) / (max - min) : 0;
  return at > 0.6 ? at - 0.35 : at + 0.35;
}

type Board = { file: string; title: string; w: number; h: number };
const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/^the /u, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();

/**
 * The approved board of a place, by the title it has on the canvas: "Goblin Cellar · Sound, desktop" for a category's
 * first chip, "Settings · Arena, landscape" for a gear. A game without boards has none, and neither has a second chip.
 */
export function boardFor(boards: readonly Board[], game: string, place: EditorPlace, size: EditorSize) {
  if (place.kind !== 'gear' && place.chip !== firstChip(place.category)) return undefined;
  const [subject, screen] = place.kind === 'gear' ? ['Settings', place.category.label] : [game, place.category.label];
  return boards.find(({ title, w, h }) => {
    const [left = '', right = ''] = title.split(' · ');
    return (
      w === size.width &&
      h === size.height &&
      plain(left) === plain(subject!) &&
      plain(right.split(',')[0]!) === plain(screen!)
    );
  });
}

/** Every Sound board draws music slots in a wider panel. A game that picks its music with plain settings has no slots. */
export const boardNeedsSlots = ({ category, kind }: EditorPlace) =>
  plain(category.label) === 'sound' && kind === 'controls';

function firstChip({ subcategories: [first] }: EditorCategory): Chip | undefined {
  return first?.kind === 'group' ? first.subcategories[0] : first;
}

export function countRows(rows: readonly EditorRow[]) {
  const count = (status: EditorRow['status']) => rows.filter((row) => row.status === status).length;
  return { passed: count('passed'), failed: count('failed'), notCovered: count('not covered') };
}

export const rowLine = ({ size, place, step, status, reason }: EditorRow) =>
  `${status.toUpperCase().padEnd(11)}  ${size.padEnd(8)}  ${place}: ${step}${reason ? ` (${reason})` : ''}`;

/** The short report: what failed first, then what nobody checked, then what works. */
export function editorReport(title: string, rows: readonly EditorRow[]): string {
  const { passed, failed, notCovered } = countRows(rows);
  const section = (heading: string, status: EditorRow['status']) => {
    const lines = rows
      .filter((row) => row.status === status)
      .map((row) => {
        const shots = row.shots?.length ? ` [${row.shots.join(', ')}]` : '';
        return `- ${row.size}, ${row.place}: ${row.step}${row.reason ? `. ${row.reason}` : ''}${shots}`;
      });
    return `## ${heading} (${lines.length})\n\n${lines.join('\n') || 'None.'}\n`;
  };
  return [
    `# Editor check: ${title}\n`,
    `${passed} passed, ${failed} failed, ${notCovered} not covered.\n`,
    section('Failed', 'failed'),
    section('Not covered', 'not covered'),
    section('Passed', 'passed'),
  ].join('\n');
}
