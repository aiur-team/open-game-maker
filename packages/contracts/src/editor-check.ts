import { z } from 'zod';

import { lockAssetIdSchema } from './assets.js';
import {
  editorCategoriesSchema,
  editorDeclSchema,
  editorItems,
  type EditorCategory,
  type EditorDecl,
  type EditorDial,
  type EditorField,
  type EditorPreset,
} from './editor-categories.js';
import { controlDeclSchema, type ControlDecl, type ValueDecl } from './game-editor.js';
import { validateValue } from './editor-value.js';

/** A declaration of the editor that is wrong, where it is, and why. An error stops a build. */
export type EditorProblem = { level: 'error' | 'warning'; path: string; code: string; message: string };

/** Sums of steps such as 0.1 are not exact. */
const TOLERANCE = 1e-9;

/** Test values every game means the same by. The host draws its own icons for them. */
const FIXED_TESTS = ['test.safe', 'test.still', 'test.unseen'];

/** Widgets whose value the host or the SDK looks up by its kind. */
const ONE_PER_GAME = [
  ['lines', 'lines-many'],
  ['hd2d', 'looks-many'],
] as const;
/** Settings with a place of their own in the editor. */
const UNLISTED = ['custom', 'looks', 'hd2d'];

type Declared = {
  controls: readonly ControlDecl[];
  byId: ReadonlyMap<string, ControlDecl>;
  categories: readonly EditorCategory[];
  editor: EditorDecl;
  report(path: string, code: string, message: string, level?: EditorProblem['level']): void;
};

type OlderPanel = { controls?: unknown; arena?: { enemies?: unknown } } | null | undefined;
const listOf = <T>(value: unknown) => (Array.isArray(value) ? (value as T[]) : []);

/** A list of controls with what may stand beside it: a chip or a category's settings. */
type Panel = {
  path: string;
  isLook: boolean;
  controls: readonly string[];
  actions?: { id: string }[] | undefined;
  presets?: EditorPreset[] | undefined;
  dials?: EditorDial[] | undefined;
};

/** What a schema says is wrong. Two entries with one id are their own code. */
function readPart<T>(schema: z.ZodType<T>, value: unknown, path: string, report: Declared['report']): T | undefined {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  for (const issue of parsed.error.issues)
    report(
      [path, ...issue.path].join('.'),
      issue.code === 'custom' && issue.message.includes('must be unique') ? 'duplicate' : 'schema',
      issue.message,
    );
  return undefined;
}

type Bounded = ControlDecl & { widget: { kind: 'slider' | 'count'; min: number; max: number; step?: number } };
const isGlobalNumber = (control: ControlDecl | undefined): control is Bounded =>
  control?.scope === 'global' && (control.widget.kind === 'slider' || control.widget.kind === 'count');

function checkControls({ controls, byId, editor, report }: Declared): void {
  const seen = new Set<string>();
  controls.forEach((control, index) => {
    const path = `controls.${index}`;
    if (seen.has(control.id)) report(`${path}.id`, 'duplicate', `${control.id} is declared twice`);
    seen.add(control.id);
    checkDefault(control, `${path}.default`, report);
    if (control.applies === 'next' && !control.next && !editor.next)
      report(`${path}.applies`, 'next-missing', `${control.id} needs the game's word for "next": set editor.next`);
    checkLength(control, path, byId, report);
    checkBelow(control, path, byId, report);
  });
  for (const [kind, code] of ONE_PER_GAME) {
    const [, second] = controls.flatMap(({ widget }, index) => (widget.kind === kind ? [index] : []));
    if (second !== undefined) report(`controls.${second}`, code, `A game has one control with the ${kind} widget`);
  }
}

/** A default between two steps works, and the first drag puts it on one: untidy, and no reason to stop a build. */
function checkDefault(decl: ValueDecl, path: string, report: Declared['report']): void {
  const result = validateValue(decl, decl.default);
  if (result.ok) return;
  const stepless = { ...decl.widget, step: undefined } as ValueDecl['widget'];
  const isOffStep = result.reason === 'range' && validateValue({ ...decl, widget: stepless }, decl.default).ok;
  report(
    path,
    'default-invalid',
    `The default of ${decl.label} ${isOffStep ? 'is between two steps' : `does not fit its widget: ${result.reason}`}`,
    isOffStep ? 'warning' : 'error',
  );
}

function checkLength(control: ControlDecl, path: string, byId: Declared['byId'], report: Declared['report']): void {
  const { widget } = control;
  if (widget.kind !== 'curve' || typeof widget.length === 'number') return;
  const source = byId.get(widget.length.control);
  const at = `${path}.widget.length`;
  if (!isGlobalNumber(source))
    return report(at, 'length-invalid', `${widget.length.control} is not a global slider or count`);
  const { kind, min, step } = source.widget;
  if (min < 1 || (kind === 'slider' && !(Number.isInteger(min) && Number.isInteger(step))))
    return report(at, 'length-invalid', `${source.id} must give whole numbers from 1 up`);
  if (Array.isArray(control.default) && control.default.length !== source.default)
    report(
      at,
      'length-invalid',
      `The default has ${control.default.length} values and ${source.id} says ${source.default}`,
    );
}

/** `low + by <= high` must be able to hold all along the chain, and hold for the defaults. */
function checkBelow(control: ControlDecl, path: string, byId: Declared['byId'], report: Declared['report']): void {
  if (!control.below) return;
  const at = `${path}.below`;
  const other = byId.get(control.below.control);
  if (!isGlobalNumber(control) || !isGlobalNumber(other))
    return report(at, 'below-invalid', `${control.id} and ${control.below.control} must be global sliders or counts`);
  const by = control.below.by ?? 0;
  if (Number(control.default) + by > Number(other.default) + TOLERANCE)
    return report(at, 'below-invalid', `The default of ${control.id} is not ${by} below that of ${other.id}`);
  const seen = new Set<string>();
  let least = control.widget.min;
  for (let low: ControlDecl = control; low.below;) {
    seen.add(low.id);
    const high = byId.get(low.below.control);
    if (!isGlobalNumber(high)) return; // Reported at the control that names it.
    if (seen.has(high.id)) return report(at, 'below-invalid', `${control.id} ends up below itself`);
    least = Math.max(high.widget.min, least + (low.below.by ?? 0));
    if (least > high.widget.max + TOLERANCE)
      return report(at, 'below-invalid', `${high.id} has no room above ${control.id}`);
    low = high;
  }
}

function panelsOf(categories: readonly EditorCategory[]): Panel[] {
  return categories.flatMap((category, index) => {
    const path = `editorCategories.${index}`;
    const chips = category.subcategories.flatMap((chip, at): Panel[] =>
      chip.kind === 'controls' || chip.kind === 'look'
        ? [{ ...chip, path: `${path}.subcategories.${at}`, isLook: chip.kind === 'look' }]
        : [],
    );
    return category.settings ? [...chips, { ...category.settings, path: `${path}.settings`, isLook: false }] : chips;
  });
}

function checkPreset(preset: EditorPreset, path: string, panel: Panel, { byId, report }: Declared): void {
  if (preset.hd2d !== undefined && !panel.isLook)
    report(`${path}.hd2d`, 'preset-invalid', 'Only a look chip has presets with hd2d');
  for (const [id, value] of Object.entries(preset.values)) {
    const control = byId.get(id);
    const at = `${path}.values.${id}`;
    if (control?.scope !== 'global') {
      report(at, 'preset-invalid', `${id} is not a global control of this game`);
      continue;
    }
    /* A preset's curve is fitted to the length the game has at that moment, so any length will do. */
    const { widget } = control;
    const fitted = widget.kind === 'curve' && Array.isArray(value) ? { ...widget, length: value.length } : widget;
    const result = validateValue({ widget: fitted, default: control.default }, value);
    if (!result.ok) report(at, 'preset-invalid', `The value for ${id} does not fit its widget: ${result.reason}`);
  }
}

function checkDial(dial: EditorDial, path: string, { byId, report }: Declared): void {
  if (new Set(dial.targets.map(({ control }) => control)).size < dial.targets.length)
    report(`${path}.targets`, 'dial-invalid', `${dial.label} names a control twice`);
  dial.targets.forEach(({ control: id, from, to }, index) => {
    const at = `${path}.targets.${index}`;
    const control = byId.get(id);
    if (!isGlobalNumber(control)) return report(at, 'dial-invalid', `${id} is not a global slider or count`);
    const { min, max } = control.widget;
    if (from === to || Math.min(from, to) < min || Math.max(from, to) > max)
      report(at, 'dial-invalid', `${from} to ${to} is no way to go for ${id}, which has ${min} to ${max}`);
  });
}

function checkPanels(declared: Declared, panels: readonly Panel[]): void {
  const tests = new Set(declared.editor.test?.map(({ id }) => id));
  for (const panel of panels) {
    panel.controls.forEach((id, index) => {
      if (!declared.byId.has(id) && !tests.has(id))
        declared.report(`${panel.path}.controls.${index}`, 'unknown-control', `${id} is not declared`);
    });
    panel.presets?.forEach((preset, index) => checkPreset(preset, `${panel.path}.presets.${index}`, panel, declared));
    panel.dials?.forEach((dial, index) => checkDial(dial, `${panel.path}.dials.${index}`, declared));
  }
}

/** A field is still written flat, with its widget's keys beside its own. */
function fieldValue({ kind, ...field }: EditorField): ValueDecl {
  return {
    ...field,
    widget: { ...field, kind: kind === 'tags' ? 'choices' : kind } as ValueDecl['widget'],
    default: field.default,
  };
}

function checkFields({ categories, report }: Declared): void {
  categories.forEach((category, index) =>
    category.subcategories.forEach((entry, at) => {
      const path = `editorCategories.${index}.subcategories.${at}`;
      const chips = entry.kind === 'group' ? entry.subcategories : [entry];
      chips.forEach((chip, child) => {
        if (!('fields' in chip)) return;
        const own = entry.kind === 'group' ? `${path}.subcategories.${child}` : path;
        (chip.fields as EditorField[] | undefined)?.forEach((field, place) => {
          /* Until the creator picks an asset the game plays its own. */
          if (field.kind === 'asset' && field.default === undefined) return;
          checkDefault(fieldValue(field), `${own}.fields.${place}.default`, report);
        });
      });
    }),
  );
}

/** The most cells a start has each way: a new scene is that large. */
const START_MAX = 16;

function checkStarts({ categories, report }: Declared): void {
  categories.forEach((category, index) =>
    category.subcategories.forEach((chip, at) => {
      if (chip.kind !== 'scenes' || !chip.starts) return;
      const { tiles, fields = {}, shapes } = chip.starts;
      const path = `editorCategories.${index}.subcategories.${at}.starts`;
      const wrong = (place: string, message: string) => report(`${path}.${place}`, 'start-invalid', message);
      const drawn = new Set(editorItems(category).flatMap(({ id, asset }) => (asset === undefined ? [] : [id])));
      for (const [mark, item] of Object.entries(tiles))
        if (!drawn.has(item)) wrong(`tiles.${mark}`, `${item} is no item of this category with an asset`);
      for (const [id, value] of Object.entries(fields)) {
        const field = chip.fields?.find((one) => one.id === id);
        if (!field || !validateValue(fieldValue(field), value).ok)
          wrong(`fields.${id}`, `The scenes have no field ${id} that takes this value`);
      }
      shapes.forEach(({ label, rows }, place) => {
        const marks = new Set(rows.join('').replaceAll(/[.\s]/gu, ''));
        const unknown = [...marks].find((mark) => tiles[mark] === undefined);
        if (rows.length > START_MAX || rows.some((row) => row.length > START_MAX))
          wrong(`shapes.${place}.rows`, `${label} is more than ${START_MAX} cells wide or long`);
        else if (!marks.size) wrong(`shapes.${place}.rows`, `${label} is empty`);
        else if (unknown !== undefined) wrong(`shapes.${place}.rows`, `${label} has a ${unknown} that no tile names`);
      });
    }),
  );
}

/** What a chip strews, and what that stands on. */
function checkScatter({ categories, report }: Declared): void {
  categories.forEach((category, index) => {
    const drawn = new Set(editorItems(category).flatMap(({ id, asset }) => (asset === undefined ? [] : [id])));
    category.subcategories.forEach((entry, at) => {
      const path = `editorCategories.${index}.subcategories.${at}`;
      const chips = entry.kind === 'group' ? entry.subcategories : [entry];
      chips.forEach((chip, place) => {
        if (chip.kind !== 'assets' || !chip.scatter) return;
        const { on } = chip.scatter;
        const wrong = (message: string) =>
          report(
            `${path}${entry.kind === 'group' ? `.subcategories.${place}` : ''}.scatter`,
            'scatter-invalid',
            message,
          );
        const unknown = on.find((item) => !drawn.has(item));
        if (category.canvas !== 'scene') wrong('Only a map scene can be strewn');
        else if (unknown !== undefined) wrong(`${unknown} is no item of this category with an asset`);
        else if (!chip.items?.some(({ id }) => drawn.has(id) && !on.includes(id)))
          wrong(`${chip.label} has no item with an asset to strew`);
      });
    });
  });
}

function checkTests({ editor, byId, report }: Declared): void {
  editor.test?.forEach((value, index) => {
    const path = `editor.test.${index}`;
    if (!value.id.startsWith('test.')) report(`${path}.id`, 'test-prefix', `${value.id} must start with "test."`);
    else if (byId.has(value.id))
      report(`${path}.id`, 'duplicate', `${value.id} is a control too, so it would be saved`);
    if (FIXED_TESTS.includes(value.id) && (value.widget.kind !== 'toggle' || value.default !== false))
      report(path, 'test-default', `${value.id} must be a toggle that starts off`);
    else checkDefault(value, `${path}.default`, report);
  });
}

function checkPlay({ editor, byId, report }: Declared, actions: ReadonlySet<string>): void {
  const tests = new Set(editor.test?.map(({ id }) => id));
  editor.play?.forEach((id, index) => {
    const path = `editor.play.${index}`;
    const control = byId.get(id);
    if (!control) {
      if (!tests.has(id) && !actions.has(id)) report(path, 'unknown-control', `${id} is not declared`);
    } else if (control.scope !== 'global' || (control.applies ?? 'live') !== 'live')
      report(path, 'play-invalid', `${id} can't change while playing: it must be global and apply live`);
  });
}

function checkTags({ editor, categories, report }: Declared, manifest: Record<string, unknown>): void {
  const palette = manifest.palette as { items?: unknown } | null | undefined;
  const older = listOf<OlderPanel>(manifest.editorPanels).flatMap((panel) =>
    listOf<{ id?: unknown } | null>(panel?.arena?.enemies),
  );
  const kinds = new Set<unknown>([
    ...listOf<{ prefab?: unknown } | null>(palette?.items).map((item) => item?.prefab),
    ...older.map((enemy) => enemy?.id),
    ...categories.flatMap(editorItems).flatMap(({ id, asset }) => [id, asset]),
  ]);
  editor.tags?.forEach((tag, index) =>
    tag.items?.forEach((kind, at) => {
      /* The game's own design may hold a kind no card places, so this only warns. A thing from the catalogue is of the kind of its asset, which no manifest lists. */
      if (!kinds.has(kind) && !lockAssetIdSchema.safeParse(kind).success)
        report(`editor.tags.${index}.items.${at}`, 'tag-kind', `No card places a ${kind}`, 'warning');
    }),
  );
}

/** A setting nobody can reach. One the game draws itself, or the chat sets, needs no place in a list. */
function unusedControls(
  { controls, categories, editor }: Declared,
  panels: readonly Panel[],
  { editorPanels }: Record<string, unknown>,
): EditorProblem[] {
  if (!categories.length) return [];
  const older = listOf<OlderPanel>(editorPanels).flatMap((panel) => listOf<string>(panel?.controls));
  const used = new Set([...panels.flatMap((panel) => panel.controls), ...older, ...(editor.play ?? [])]);
  /* A setting of one thing or kind is among the properties of the selected thing. */
  return controls.flatMap(({ id, scope, widget }, index) =>
    used.has(id) || scope !== 'global' || UNLISTED.includes(widget.kind)
      ? []
      : [{ level: 'warning', path: `controls.${index}`, code: 'unused-control', message: `No list shows ${id}` }],
  );
}

/**
 * What is wrong with the editor a game declares. A build stops on an error; the host shows the first one of a build that
 * slipped through. `manifest` and `controls` are read as they were written, valid or not.
 */
export function editorProblems(manifest: unknown, controls: unknown): EditorProblem[] {
  const source = (typeof manifest === 'object' && manifest !== null ? manifest : {}) as Record<string, unknown>;
  const problems: EditorProblem[] = [];
  const report: Declared['report'] = (path, code, message, level = 'error') =>
    void problems.push({ level, path, code, message });
  const declaredControls = readPart(z.array(controlDeclSchema), controls ?? [], 'controls', report);
  const categories = readPart(editorCategoriesSchema.optional(), source.editorCategories, 'editorCategories', report);
  const editor = readPart(editorDeclSchema.optional(), source.editor, 'editor', report);
  /* Parts that can't be read would make every name in the others look wrong. */
  if (problems.length) return problems;
  const declared: Declared = {
    controls: declaredControls ?? [],
    byId: new Map(declaredControls?.map((control) => [control.id, control])),
    categories: categories ?? [],
    editor: editor ?? {},
    report,
  };
  const panels = panelsOf(declared.categories);
  checkControls(declared);
  checkPanels(declared, panels);
  checkFields(declared);
  checkStarts(declared);
  checkScatter(declared);
  checkTests(declared);
  checkPlay(declared, new Set(panels.flatMap(({ actions }) => actions?.map(({ id }) => id) ?? [])));
  checkTags(declared, source);
  problems.push(...unusedControls(declared, panels, source));
  return problems;
}
