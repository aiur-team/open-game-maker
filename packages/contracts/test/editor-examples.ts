/* The three worked examples of docs/reference/editor-contract.md. They are what people and agents copy. */
export type Example = { controls: Record<string, unknown>[]; editorCategories: unknown[]; editor?: unknown };

const rule = (id: string, label: string, path: string, widget: object, value: unknown, more: object = {}) => {
  return { id, label, scope: 'global', path: `/globals/${path}`, widget, default: value, ...more };
};
const count = (min: number, max: number) => ({ kind: 'count', min, max, semantics: 'param' });
const restart = { applies: 'restart' };
const advanced = { ...restart, tier: 'advanced' };

/** Rules that depend on each other, a level curve and a rival table. */
export const puzzle = (): Example => ({
  controls: [
    rule('rules.colours', 'Colours', 'rules/colours', count(3, 6), 4, restart),
    rule('rules.spawncolumn', 'Start column', 'rules/spawnColumn', count(0, 7), 2, {
      ...advanced,
      below: { control: 'rules.columns', by: 1 },
    }),
    rule('rules.columns', 'Columns', 'rules/columns', count(5, 8), 6, advanced),
    rule('rules.levels', 'Levels', 'rules/levels', count(3, 20), 5, restart),
    rule(
      'rules.fall',
      'Fall speed',
      'rules/fallTicks',
      { kind: 'curve', min: 2, max: 60, step: 1, shape: 'falling', length: { control: 'rules.levels' }, axis: 'Level' },
      [48, 38, 28, 20, 14],
      restart,
    ),
    rule(
      'rivals.levels',
      'Rivals',
      'cpu/presets',
      {
        kind: 'table',
        rowLabel: 'label',
        columns: [
          { key: 'thinkTicks', label: 'Thinks', widget: { kind: 'slider', min: 5, max: 60, step: 1 } },
          { key: 'mistakes', label: 'Mistakes', widget: { kind: 'slider', min: 0, max: 50, step: 5, unit: '%' } },
        ],
      },
      [
        { label: 'Easy', thinkTicks: 40, mistakes: 35, weights: [1, 2] },
        { label: 'Hard', thinkTicks: 8, mistakes: 0, weights: [4, 9] },
      ],
      restart,
    ),
  ],
  editorCategories: [
    {
      id: 'rules',
      label: 'Rules',
      icon: 'dice',
      subcategories: [
        {
          id: 'match',
          label: 'Match',
          kind: 'controls',
          controls: ['rules.colours', 'rules.levels', 'rules.fall', 'rules.columns', 'rules.spawncolumn'],
          presets: [
            { id: 'gentle', label: 'Gentle', values: { 'rules.colours': 3, 'rules.fall': [60, 50, 40, 30, 24] } },
          ],
        },
        { id: 'rivals', label: 'Rivals', kind: 'controls', controls: ['rivals.levels'] },
      ],
    },
  ],
});

/** An arena with numbers on enemies, test switches and a dial. */
export const dungeon = (): Example => ({
  controls: [
    rule('hero.hearts', 'Hearts', 'hero/hearts', count(1, 10), 3, { applies: 'live' }),
    rule(
      'hero.damagetaken',
      'Damage taken',
      'hero/damageTaken',
      { kind: 'slider', min: 25, max: 200, step: 25, unit: '%' },
      100,
    ),
    rule(
      'floor.enemies',
      'Enemies',
      'floor/enemies',
      { kind: 'curve', min: 1, max: 14, step: 1, shape: 'rising', length: 5, axis: 'Floor' },
      [3, 5, 7, 9, 11],
      { applies: 'next' },
    ),
  ],
  editor: {
    next: 'Next floor',
    waves: true,
    play: ['hero.hearts', 'hero.damagetaken', 'test.safe', 'test.still'],
    tags: [{ id: 'red-key', label: 'Opens with the red key', items: ['chest', 'gate'] }],
    test: [
      { id: 'test.safe', label: "Can't die", widget: { kind: 'toggle' }, default: false },
      { id: 'test.still', label: 'Enemies still', widget: { kind: 'toggle' }, default: false },
    ],
  },
  editorCategories: [
    {
      id: 'arena',
      label: 'Arena',
      icon: 'swords-crossed',
      canvas: 'arena',
      subcategories: [
        {
          id: 'monsters',
          label: 'Monsters',
          kind: 'assets',
          size: [0.5, 2],
          items: [{ id: 'brute', label: 'Brute', data: { health: 8 } }],
          fields: [{ id: 'health', label: 'Health', kind: 'slider', min: 1, max: 40, step: 1, default: 4 }],
        },
      ],
      settings: {
        controls: ['hero.hearts', 'hero.damagetaken', 'floor.enemies'],
        dials: [
          {
            id: 'mercy',
            label: 'Mercy',
            targets: [
              { control: 'hero.hearts', from: 3, to: 9 },
              { control: 'hero.damagetaken', from: 100, to: 25 },
            ],
          },
        ],
      },
    },
  ],
});

/** Changes to what someone says. */
export const dialogue = (): Example => ({
  controls: [
    rule('words.lines', 'Lines', 'lines', { kind: 'lines', maxLength: 90 }, {}),
    rule('party.health', 'Party health', 'partyHealth', count(10, 200), 40, { applies: 'next' }),
  ],
  editor: { next: 'Next battle' },
  editorCategories: [
    {
      id: 'story',
      label: 'Story',
      icon: 'sliders',
      subcategories: [
        { id: 'words', label: 'Words', kind: 'controls', controls: ['words.lines'] },
        { id: 'party', label: 'Party', kind: 'controls', controls: ['party.health'] },
      ],
    },
  ],
});
