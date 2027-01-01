import { describe, expect, it } from 'vitest';

import { builtGameManifestSchema, editorProblems, gameManifestSchema, type EditorProblem } from '../src/game.js';
import { dialogue, dungeon, puzzle, type Example } from './editor-examples.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

const manifest = (more: object) => ({ ...loadJson<Record<string, unknown>>('fixtures/game.v1.json'), ...more });
const check = ({ controls, ...editor }: Example) => editorProblems(manifest(editor), controls);
const found = (problems: EditorProblem[]) => problems.map(({ path, code }) => `${code} ${path}`);

/** The example with one value replaced, by its path. */
function broken(example: () => Example, path: string, value: unknown): Example {
  const copy = structuredClone(example());
  const keys = path.split('/');
  const last = keys.pop()!;
  const parent = keys.reduce((at, key) => (at as Record<string, unknown>)[key], copy as unknown);
  (parent as Record<string, unknown>)[last] = value;
  return copy;
}

describe('a declared editor', () => {
  it.each([puzzle, dungeon, dialogue])('has no problems in the example $name', (example) => {
    const { controls: _controls, ...editor } = example();
    expect(check(example()).filter(({ level }) => level === 'error')).toEqual([]);
    expect(gameManifestSchema.safeParse(manifest(editor)).error?.issues).toBeUndefined();
    expect(emittedValidator('game.v1')(manifest(editor))).toBe(true);
  });

  const levels = { kind: 'slider', min: 3, max: 20 };
  const safe = { id: 'test.safe', label: "Can't die", widget: { kind: 'toggle' }, default: true };
  const match = 'editorCategories/0/subcategories/0';
  const mercy = 'editorCategories/0/settings/dials/0/targets';
  it.each<[string, () => Example, string, unknown, string?]>([
    ['schema', dungeon, 'editor/play', 7],
    ['schema', puzzle, 'controls/0/applies', 'later'],
    ['schema', dungeon, 'editorCategories/0/subcategories/0/size', [2, 0.5]],
    ['unknown-control', puzzle, `${match}/controls/0`, 'rules.colors'],
    ['unknown-control', dungeon, 'editor/play/2', 'test.unseen'],
    ['duplicate', dialogue, 'controls/2', dialogue().controls[1], 'controls.2.id'],
    ['duplicate', dungeon, 'editor/test/1/id', 'test.safe', 'editor.test'],
    ['default-invalid', puzzle, 'controls/0/default', 9],
    ['default-invalid', puzzle, 'controls/5/default/0/mistakes', 33, 'controls.5.default'],
    ['default-invalid', dungeon, 'editorCategories/0/subcategories/0/fields/0/default', 41],
    ['preset-invalid', puzzle, `${match}/presets/0/values/rules.colours`, 9],
    ['preset-invalid', puzzle, `${match}/presets/0/values`, { 'rules.gone': 1 }, undefined],
    ['preset-invalid', puzzle, `${match}/presets/0/hd2d`, {}],
    ['dial-invalid', dungeon, `${mercy}/0/to`, 11, `${mercy}/0`],
    ['dial-invalid', dungeon, `${mercy}/0/control`, 'floor.enemies', `${mercy}/0`],
    ['below-invalid', puzzle, 'controls/1/below', { control: 'rules.gone' }],
    ['below-invalid', puzzle, 'controls/1/below/by', 5, 'controls.1.below'],
    ['below-invalid', puzzle, 'controls/1/below', { control: 'rules.spawncolumn' }],
    ['length-invalid', puzzle, 'controls/4/widget/length', { control: 'rules.gone' }],
    ['length-invalid', puzzle, 'controls/4/default', [48, 38], 'controls.4.widget.length'],
    ['length-invalid', puzzle, 'controls/3/widget', levels, 'controls.4.widget.length'],
    ['play-invalid', dungeon, 'editor/play/0', 'floor.enemies'],
    ['next-missing', dialogue, 'editor', {}, 'controls.1.applies'],
    ['test-prefix', dungeon, 'editor/test/1/id', 'cheat.still', 'editor.test.1.id'],
    ['test-default', dungeon, 'editor/test/0', safe],
    ['lines-many', dialogue, 'controls/1/widget', { kind: 'lines', maxLength: 90 }, 'controls.1'],
  ])('says %s and where (%#)', (code, example, path, value, at = path) => {
    let changed = broken(example, path, value);
    if (code === 'test-prefix') changed = broken(() => changed, 'editor/play', []);
    if (code === 'lines-many') changed = broken(() => changed, 'controls/1/default', {});
    const [first, ...rest] = check(changed).filter(({ level }) => level === 'error');
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ level: 'error', code });
    expect(first!.path.startsWith(at.replaceAll('/', '.'))).toBe(true);
  });

  it('refuses a chain with no room at its far end', () => {
    const chain = (max: number) => {
      const example = puzzle();
      example.controls[2]!.below = { control: 'rules.levels', by: 0 };
      Object.assign(example.controls[3]!, { widget: { kind: 'count', min: 1, max, semantics: 'param' }, default: 5 });
      example.controls[2]!.default = 5;
      return check(example);
    };
    expect(chain(5)).toEqual([]);
    /* Columns go from 5 up, so 5 is the least the levels can be. */
    expect(found(chain(4)).filter((problem) => problem.startsWith('below'))).toEqual([
      'below-invalid controls.1.below',
      'below-invalid controls.2.below',
    ]);
  });

  /* Both work in the game as it is; a build that stopped here would keep every other change from players. */
  it('only warns of a default between steps and of a tag for a kind no card places', () => {
    const example = broken(dungeon, 'controls/1/widget/step', 40);
    expect(check(example)).toEqual([
      expect.objectContaining({ level: 'warning', code: 'default-invalid', path: 'controls.1.default' }),
      expect.objectContaining({ level: 'warning', code: 'tag-kind', path: 'editor.tags.0.items.0' }),
      expect.objectContaining({ level: 'warning', code: 'tag-kind', path: 'editor.tags.0.items.1' }),
    ]);
    const { controls, ...editor } = dungeon();
    const editorPanels = [null, { id: 'arena', arena: { enemies: [{ id: 'chest' }, { id: 'gate' }] } }];
    expect(editorProblems(manifest({ ...editor, editorPanels }), controls)).toEqual([]);
  });

  it('allows a pair whose steps do not add up exactly', () => {
    const tenths = { kind: 'slider', min: 0, max: 1, step: 0.1 };
    const pair = [
      { ...puzzle().controls[1], widget: tenths, default: 0.2, below: { control: 'rules.columns', by: 0.1 } },
      { ...puzzle().controls[2], widget: tenths, default: 0.3 },
    ];
    expect(editorProblems({}, pair)).toEqual([]);
  });

  it('only warns of a setting no list shows, and of none in a game without the new editor', () => {
    const example = broken(dialogue, 'editorCategories/0/subcategories/1/controls', []);
    expect(check(example)).toEqual([expect.objectContaining({ level: 'warning', code: 'unused-control' })]);
    expect(check({ ...example, editorCategories: [] })).toEqual([]);
  });

  /* A bad editor must not stop play, and its author must hear of it. */
  it('drops a bad editor block from a build and refuses it in a source manifest', () => {
    const bad = manifest({ editor: { play: 7 } });
    expect(builtGameManifestSchema.parse(bad).editor).toBeUndefined();
    expect(gameManifestSchema.safeParse(bad).error?.issues[0]?.path).toEqual(['editor', 'play']);
  });
});

it('has no warning about a setting of one thing, which is among the properties of that thing', () => {
  const example = broken(dialogue, 'editorCategories/0/subcategories/1/controls', []);
  const ofOneThing = { ...example.controls[1], scope: 'instance', path: '/props/health' };
  expect(check({ ...example, controls: [example.controls[0]!, ofOneThing] })).toEqual([]);
});

describe('the shapes a new scene starts from', () => {
  /* Rooms and a bend of a track: the shapes are the game's, so nothing here may know which they are. */
  const scenes = (starts: object) => [
    {
      ...{ id: 'map', label: 'Map', icon: 'map-folded', canvas: 'scene' },
      subcategories: [
        {
          ...{ id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Pool' }, starts },
          fields: [{ id: 'chance', label: 'How often', kind: 'slider', min: 0, max: 100, default: 35 }],
        },
        {
          ...{ id: 'pieces', label: 'Pieces', kind: 'assets' },
          items: [
            { id: 'floor', label: 'Floor', asset: 't3:pack/floor' },
            { id: 'asphalt', label: 'Asphalt', asset: 't3:pack/asphalt' },
            { id: 'kerb', label: 'Kerb', asset: 't3:pack/kerb' },
            { id: 'hole', label: 'Hole' },
          ],
        },
      ],
    },
  ];
  const temple = {
    tiles: { '#': 'floor' },
    fields: { chance: 50 },
    shapes: [{ id: 'temple', label: 'Temple', rows: ['.###.', '#####'] }],
  };
  const bend = {
    tiles: { '#': 'asphalt', k: 'kerb' },
    shapes: [{ id: 'bend', label: 'Bend', rows: ['k###', 'k#..', 'k#'] }],
  };
  const wrongStarts = (starts: object) =>
    check({ controls: [], editorCategories: scenes(starts) }).map(({ code, path }) => `${code} ${path}`);
  const at = 'start-invalid editorCategories.0.subcategories.0.starts';

  it('takes any shapes made of the items of their category', () => {
    expect(wrongStarts(temple)).toEqual([]);
    expect(wrongStarts(bend)).toEqual([]);
    /* A new game has no art on day one. */
    expect(wrongStarts({ ...temple, tiles: { '#': 'hole' } })).toEqual([]);
  });

  it.each([
    ['an item nobody declared', { ...temple, tiles: { '#': 'lava' } }, 'tiles.#'],
    ['a value its field does not take', { ...temple, fields: { chance: 101 } }, 'fields.chance'],
    ['a field the scenes lack', { ...temple, fields: { theme: 'cave' } }, 'fields.theme'],
    ['17 rows', { ...temple, shapes: [{ ...temple.shapes[0], rows: Array(17).fill('#') }] }, 'shapes.0.rows'],
    ['17 cells in a row', { ...temple, shapes: [{ ...temple.shapes[0], rows: ['#'.repeat(17)] }] }, 'shapes.0.rows'],
    ['a shape of dots', { ...temple, shapes: [{ ...temple.shapes[0], rows: ['...', '.'] }] }, 'shapes.0.rows'],
    ['a character without a tile', { ...temple, shapes: [{ ...temple.shapes[0], rows: ['#x#'] }] }, 'shapes.0.rows'],
  ])('stops a build whose starts have %s', (_, starts, place) => {
    expect(wrongStarts(starts)).toEqual([`${at}.${place}`]);
  });
});

describe('what a chip strews over a scene', () => {
  /* Furniture in a room, and trees and stones beside a street. */
  const chips = (scatter: object, more: object = {}) => [
    {
      ...{ id: 'map', label: 'Map', icon: 'map-folded', canvas: 'scene', ...more },
      subcategories: [
        {
          ...{ id: 'ground', label: 'Ground', kind: 'assets' },
          items: [
            { id: 'floor', label: 'Floor', asset: 't3:pack/floor' },
            { id: 'verge', label: 'Verge', asset: 't3:pack/verge' },
            { id: 'hole', label: 'Hole' },
          ],
        },
        {
          ...{ id: 'things', label: 'Things', kind: 'assets', scatter },
          items: [{ id: 'tree', label: 'Tree', asset: 't3:pack/tree' }],
        },
      ],
    },
  ];
  const wrong = (scatter: object, more?: object) =>
    found(check({ controls: [], editorCategories: chips(scatter, more) }));
  const at = 'scatter-invalid editorCategories.0.subcategories.1.scatter';

  it('stands on items of its category, in a map scene', () => {
    expect(wrong({ label: 'Dressing', on: ['floor'] })).toEqual([]);
    expect(wrong({ label: 'Greenery', on: ['verge', 'floor'] })).toEqual([]);
    /* One without an asset is a block on the map. */
    expect(wrong({ label: 'Dressing', on: ['hole'] })).toEqual([]);
    expect(wrong({ label: 'Dressing', on: ['lava'] })).toEqual([at]);
    expect(wrong({ label: 'Dressing', on: ['tree'] })).toEqual([at]);
    expect(wrong({ label: 'Dressing', on: ['floor'] }, { canvas: 'arena' })).toEqual([at]);
  });
});

describe('the light of 2D scenes', () => {
  const light = (id: string) => ({
    id,
    label: 'Light',
    scope: 'global',
    path: '/globals/looks',
    widget: { kind: 'hd2d' },
    default: {},
  });

  it('is one control, in no list', () => {
    const { controls, ...editor } = dungeon();
    const problems = (...ids: string[]) => editorProblems(manifest(editor), [...controls, ...ids.map(light)]);
    const before = problems();
    expect(problems('look.scenes')).toEqual(before);
    expect(found(problems('look.scenes', 'look.others'))).toContain(`looks-many controls.${controls.length + 1}`);
  });
});
