import { describe, expect, it } from 'vitest';

import { gameToHostSchema, SDK_PROTOCOL } from '../src/bridge.js';
import {
  builtGameManifestSchema,
  controlDeclSchema,
  EDITOR_ICONS,
  editorCategorySchema,
  editorControlSets,
  editorFieldSchema,
  editorItems,
  editorSubcategories,
  editorSubcategorySchema,
  gameManifestSchema,
  type EditorCategory,
} from '../src/game.js';
import { outlines } from './editor-outlines.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const gameJson = emittedValidator('game.v1');
const manifest = (editorCategories?: unknown) => ({
  ...loadJson<Record<string, unknown>>('fixtures/game.v1.json'),
  ...(editorCategories === undefined ? {} : { editorCategories }),
});
const issues = (value: unknown) =>
  gameManifestSchema.safeParse(value).error?.issues.map(({ path, message }) => `${path.join('.')}: ${message}`) ?? [];

const games = Object.entries(outlines).map(([game, outline]) => ({ game, ...outline }));
const parsed = games.map((entry) => ({
  ...entry,
  categories: entry.categories.map((category) => editorCategorySchema.parse(category)),
}));
const labels = (category: EditorCategory) => category.subcategories.map(({ label }) => label);

/** A small valid category to break one way at a time. */
const arena = () => ({
  id: 'arena',
  label: 'Arena',
  icon: 'swords-crossed',
  canvas: 'arena',
  subcategories: [{ id: 'monsters', label: 'Monsters', kind: 'assets', items: [{ id: 'slime', label: 'Slime' }] }],
});
const controls = (id: string) => ({ id, label: id, kind: 'controls', controls: ['game.speed'] });

describe('the five games', () => {
  it.each(games)('declares $game in both schema forms', ({ categories, controls }) => {
    expect(issues(manifest(categories))).toEqual([]);
    expect(gameJson(manifest(categories))).toBe(true);
    for (const control of controls) expect(controlDeclSchema.safeParse(control).error?.issues).toBeUndefined();
  });

  it.each(parsed)('names every control of $game once', ({ categories, controls }) => {
    const named = categories.flatMap(editorControlSets).flatMap((set) => set.controls);
    expect([...named].sort()).toEqual(controls.map(({ id }) => id).sort());
  });

  it('shows the tiles the boards show, in their order', () => {
    expect(
      Object.fromEntries(parsed.map(({ game, categories }) => [game, categories.map(({ label }) => label)])),
    ).toEqual({
      'Goblin Cellar': ['Arena', 'Map', 'Sound'],
      'Blobs VS Blocks': ['Rules', 'Sound'],
      'Dusk Helm': ['Arena', 'Map', 'Visuals', 'Run', 'Sound'],
      'The House of Loki': ['Arena', 'Tuning', 'Sound'],
      RestoreBound: ['Arena', 'Map', 'Sound'],
    });
    for (const { categories } of parsed) expect(labels(categories.at(-1)!)).toEqual(['Music', 'Effects']);
    const [arena, map] = parsed[0]!.categories;
    expect(labels(arena!)).toEqual(['Monsters', 'Items', 'Environment', 'Mechanics']);
    expect(labels(map!)).toEqual([
      'Scenes',
      'Floors & walls',
      'Set dressing',
      'Mechanics',
      'Interactables',
      'Start area',
    ]);
  });

  it('leaves no icon, kind or canvas unused', () => {
    const categories = parsed.flatMap((entry) => entry.categories);
    const subcategories = categories.flatMap((category) => [
      ...category.subcategories,
      ...editorSubcategories(category),
    ]);
    const fields = subcategories.flatMap((entry) => ('fields' in entry ? (entry.fields ?? []) : []));
    const kinds = (schema: { options: { shape: { kind: { value: string } } }[] }) =>
      new Set(schema.options.map((option) => option.shape.kind.value));
    expect(new Set([...categories, ...subcategories].flatMap(({ icon }) => icon ?? []))).toEqual(new Set(EDITOR_ICONS));
    /* The boards of `look` come with its panel (#4443). */
    expect(new Set([...subcategories.map(({ kind }) => kind), 'look'])).toEqual(kinds(editorSubcategorySchema));
    expect(new Set(fields.map((field) => (field as { kind: string }).kind))).toEqual(kinds(editorFieldSchema));
    expect(new Set(categories.map(({ canvas }) => canvas))).toEqual(new Set(['arena', 'scene', undefined]));
  });
});

it.each([
  ['no declaration', undefined],
  ['no category', []],
  ['one category', [arena()]],
  ['cards for the level it is showing', [{ ...arena(), canvas: 'level' }]],
])('accepts a game with %s', (_, categories) => {
  expect(issues(manifest(categories))).toEqual([]);
  expect(gameJson(manifest(categories))).toBe(true);
});

describe('refusals', () => {
  const monsters = arena().subcategories[0]!;
  const withPicture = (thumbnail: string) => {
    const items = [{ id: 'slime', label: 'Slime', thumbnail }];
    return [{ ...arena(), subcategories: [{ ...monsters, items }] }];
  };
  const withFields = (fields: unknown[]) => [{ ...arena(), subcategories: [{ ...monsters, fields }] }];

  it.each([
    ['an unknown category icon', [{ ...arena(), icon: 'mountain' }], '0.icon: '],
    ['an unknown subcategory icon', [{ ...arena(), subcategories: [{ ...monsters, icon: 'gear' }] }], '0.icon: '],
    ['an unknown field kind', withFields([{ id: 'level', label: 'Level', kind: 'stepper' }]), 'fields.0.kind: '],
    ['a default of the wrong type', withFields([{ id: 'x', label: 'X', kind: 'toggle', default: 1 }]), '0.default: '],
    ['an unknown subcategory kind', [{ ...arena(), subcategories: [{ ...monsters, kind: 'list' }] }], '0.kind: '],
    ['a screenshot outside the build', [{ ...arena(), screenshot: 'https://example.com/a.png' }], '0.screenshot: '],
    ['a card’s picture outside the build', withPicture('/etc/slime.png'), 'items.0.thumbnail: '],
    ['a category with nothing in it', [{ ...arena(), subcategories: [] }], '0.subcategories: '],
    [
      'an unstable action id',
      [{ ...arena(), settings: { controls: [], actions: [{ id: 'bad id', label: 'Clear' }] } }],
      '0.settings.actions.0.id: ',
    ],
  ])('refuses %s in both schema forms', (_, categories, at) => {
    expect(issues(manifest(categories)).join('\n')).toContain(at);
    expect(gameJson(manifest(categories))).toBe(false);
  });

  const level = { id: 'level', label: 'Level', kind: 'toggle', default: false };
  it.each([
    ['categories', [arena(), arena()], 'IDs must be unique'],
    ['subcategories', [{ ...arena(), subcategories: [controls('run'), controls('run')] }], 'IDs must be unique'],
    ['fields', withFields([level, level]), 'IDs must be unique'],
    [
      'items across the subcategories of one category',
      [{ ...arena(), subcategories: [monsters, { ...monsters, id: 'bosses' }] }],
      'Item IDs must be unique in a category',
    ],
  ])('refuses duplicate ids among %s', (_, categories, message) => {
    expect(issues(manifest(categories)).join('\n')).toContain(message);
  });

  it('refuses assets that could not be placed or found', () => {
    expect(issues(manifest([{ ...arena(), canvas: undefined }])).join('\n')).toContain('Assets need a canvas');
    const empty = { id: 'items', label: 'Items', kind: 'assets' };
    expect(issues(manifest([{ ...arena(), subcategories: [empty] }])).join('\n')).toContain('Assets need items');
  });
});

it('drops a bad declaration from a built game and still loads the game', () => {
  const doc = manifest([{ ...arena(), icon: 'mountain' }]);
  const built = builtGameManifestSchema.safeParse(doc);
  expect(built.success).toBe(true);
  expect(built.data?.editorCategories).toBeUndefined();
  const ready = { v: 1, id: 'g-1', t: 'ready', payload: { protocol: SDK_PROTOCOL, manifest: doc, marks: [] } };
  expect(gameToHostSchema.safeParse(ready).success).toBe(true);
  expect(builtGameManifestSchema.parse(manifest([arena()])).editorCategories).toEqual([arena()]);
});

it('opens grouped subcategories out and lists the settings last', () => {
  const [arena, , sound] = parsed[0]!.categories;
  expect(editorSubcategories(arena!).map(({ id }) => id)).toEqual([
    'monsters',
    'items',
    'walls',
    'set-dressing',
    'mechanics',
  ]);
  expect(editorItems(arena!).map(({ id }) => id)).toContain('dig-a-hole');
  expect(editorControlSets(sound!).map((set) => set.controls[0])).toEqual([
    'music.floors',
    'sfx.sword',
    'volume.music',
  ]);
});
