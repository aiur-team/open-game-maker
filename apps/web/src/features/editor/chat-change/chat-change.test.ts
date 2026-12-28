import { describe, expect, it } from 'vitest';

import {
  chatValue,
  type ChangedValue,
  type ControlDecl,
  type DesignDoc,
  type OfferedStep,
} from '@ogm/contracts/browser';

import { designServer } from '../session-test-fixtures';
import { createIntent } from '../transactions';
import { applyChange, canUndo, undoChange } from './apply';
import { changeLine, findSetting, onlyAsks, spokenLine } from './decide';

const control = (id: string, label: string, widget: object, value: unknown) =>
  ({ id, label, scope: 'global', path: `/globals/${id}`, widget, default: value }) as ControlDecl;
const slider = { kind: 'slider', min: 0, max: 5, step: 0.5 };
const controls = [
  control('hero.speed', 'Speed', slider, 3),
  control('world.gravity', 'Gravity', slider, 2),
  control('sky.weather', 'Weather', { kind: 'choice', options: [{ value: 'r', label: 'Rain' }] }, 'sun'),
  control('wall.colour', 'Walls', { kind: 'color' }, '#111111'),
];
const shipped: DesignDoc = { schemaVersion: 1, globals: {}, entities: {} };
const faster: OfferedStep = { control: 'hero.speed', label: 'Speed', from: 3, times: 1.15 };

function open(doc = shipped) {
  const server = designServer(doc);
  const editor = { controls, sessionStore: server.store };
  const state = () => server.store.getState();
  return {
    ...{ ...server, editor, state },
    speed: () => state().doc.globals['hero.speed'] ?? 3,
    line: (change: OfferedStep[], changed?: ChangedValue[]) =>
      changeLine({ change, changed }, { controls, doc: state().doc }),
    byHand: (id: string, value: unknown) =>
      state().submit(createIntent(state().doc, [{ op: 'set', control: id, targets: 'global', value }], id)),
  };
}

describe('a change the chat makes', () => {
  it('is one step of the editor, which its own Undo takes back', async () => {
    const { editor, state, speed, line, postTransaction } = open();
    const changed = (await applyChange(editor, [faster]))!;
    expect(changed).toEqual([{ control: 'hero.speed', from: 3, to: 3.5 }]);
    expect(speed()).toBe(3.5);
    expect(postTransaction).toHaveBeenCalledOnce();
    expect(line([faster], changed)).toEqual({ is: 'changed', parts: [{ label: 'Speed', from: '3', to: '3.5' }] });
    await state().undo();
    expect(state().doc).toEqual(shipped);
    expect(state().canUndo).toBe(false);
    expect(line([faster], changed)).toEqual({ is: 'undone' });
  });

  it('makes several settings one step', async () => {
    const { editor, state } = open();
    const gravity: OfferedStep = { control: 'world.gravity', label: 'Gravity', from: 2, to: 1 };
    await applyChange(editor, [faster, gravity]);
    expect(state().doc.globals).toEqual({ 'hero.speed': 3.5, 'world.gravity': 1 });
    await state().undo();
    expect(state().doc).toEqual(shipped);
  });

  // The person may have moved the slider while the model was thinking.
  it('leaves a setting alone that was moved since, and says what a press would do', async () => {
    const { editor, speed, line, byHand } = open();
    const more: OfferedStep = { control: 'hero.speed', label: 'Speed', from: 3, add: 1 };
    await byHand('hero.speed', 2);
    expect(await applyChange(editor, [more])).toBeUndefined();
    expect(speed()).toBe(2);
    expect(line([more])).toEqual({ is: 'waiting', parts: [{ label: 'Speed', from: '2', to: '3' }] });
    expect(await applyChange(editor, [more], true)).toEqual([{ control: 'hero.speed', from: 2, to: 3 }]);
  });

  // "Faster" twice in a row, or the same value set by hand: the first one is not the second one's work.
  it('does not take the value for its own when something else set it', async () => {
    const { editor, line } = open();
    await applyChange(editor, [faster]);
    expect(await applyChange(editor, [faster])).toBeUndefined();
    expect(line([faster])).toEqual({ is: 'waiting', parts: [{ label: 'Speed', from: '3.5', to: '4' }] });
  });

  it('sees an edit by hand that is still being saved', async () => {
    const { editor, speed, byHand } = open();
    const first = byHand('world.gravity', 1);
    const second = byHand('hero.speed', 5);
    expect(await applyChange(editor, [faster])).toBeUndefined();
    await Promise.all([first, second]);
    expect(speed()).toBe(5);
  });

  it('makes no step at the end of a range, and claims none', async () => {
    const { editor, state, line, byHand } = open();
    await byHand('hero.speed', 5);
    const steps = state().steps?.length;
    const change = [{ ...faster, from: 5 }];
    const changed = (await applyChange(editor, change))!;
    expect(state().steps).toHaveLength(steps!);
    expect(line(change, changed)).toMatchObject({ is: 'end', parts: [{ label: 'Speed', to: '5' }] });
  });

  it('does nothing without the edit lease or when the server refuses it', async () => {
    const locked = open();
    locked.store.setState({ readOnly: true });
    expect(await applyChange(locked.editor, [faster], true)).toBeUndefined();
    expect(locked.speed()).toBe(3);
    const refused = open();
    refused.postTransaction.mockResolvedValueOnce({ ok: false, kind: 'invalid', message: 'no' } as never);
    expect(await applyChange(refused.editor, [faster])).toBeUndefined();
    expect(refused.speed()).toBe(3);
  });

  it('never writes a setting this build does not have', async () => {
    const { editor, state, line } = open();
    const gone: OfferedStep = { control: 'admin.x', label: 'X', from: 1, to: 2 };
    expect(await applyChange(editor, [gone], true)).toBeUndefined();
    expect(state().doc).toEqual(shipped);
    expect(line([gone])).toEqual({ is: 'unfit' });
  });
});

// The game says that the slowest may not pass the fastest. To move only one would be refused, or break the game.
it('moves along what the game ties to it, and says so', async () => {
  const tied = [
    { ...control('foe.least', 'Slowest foe', slider, 2), below: { control: 'foe.most', by: 1 } },
    control('foe.most', 'Fastest foe', slider, 3.5),
    control('foe.steps', 'Steps', { kind: 'count', min: 1, max: 5, semantics: 'param' }, 2),
    control('foe.power', 'Power', { kind: 'curve', min: 0, max: 9, length: { control: 'foe.steps' } }, [1, 2]),
  ] as ControlDecl[];
  const { store } = designServer(shipped);
  const editor = { controls: tied, sessionStore: store };
  const change: OfferedStep[] = [{ control: 'foe.least', label: 'Slowest foe', from: 2, to: 3.5 }];
  const changed = (await applyChange(editor, change))!;
  expect(changed).toEqual([
    { control: 'foe.least', from: 2, to: 3.5 },
    { control: 'foe.most', from: 3.5, to: 4.5, tied: true },
  ]);
  const line = changeLine({ change, changed }, { controls: tied, doc: store.getState().doc });
  expect(spokenLine(line)).toBe('Slowest foe 2 to 3.5, and with it Fastest foe 3.5 to 4.5.');
  await undoChange(editor, changed);
  expect(store.getState().doc).toEqual(shipped);

  // The person has raised the slowest since. To lower the fastest again would put it under that one.
  const most: OfferedStep[] = [{ control: 'foe.most', label: 'Fastest foe', from: 3.5, to: 5 }];
  const raised = (await applyChange(editor, most))!;
  const byHand = (id: string, value: number) =>
    store
      .getState()
      .submit(createIntent(store.getState().doc, [{ op: 'set', control: id, targets: 'global', value }], id));
  await byHand('foe.least', 4);
  expect(canUndo(editor, raised)).toBe(false);
  await undoChange(editor, raised);
  expect(store.getState().doc.globals).toEqual({ 'foe.most': 5, 'foe.least': 4 });
  await store.getState().undo();
  await store.getState().undo();

  const more: OfferedStep[] = [{ control: 'foe.steps', label: 'Steps', from: 2, add: 1 }];
  const longer = (await applyChange(editor, more))!;
  expect(store.getState().doc.globals).toEqual({ 'foe.steps': 3, 'foe.power': [1, 2, 2] });
  await store
    .getState()
    .submit(createIntent(store.getState().doc, [{ op: 'set', control: 'foe.most', targets: 'global', value: 5 }], 'x'));
  expect(canUndo({ controls: tied, sessionStore: designServer(store.getState().doc).store }, longer)).toBe(false);
  await undoChange(editor, longer);
  expect(store.getState().doc.globals).toEqual({ 'foe.most': 5 });
});

it('offers no Undo that would push a tied setting, which stayed then and was moved since', async () => {
  const pair = [
    { ...control('low', 'Low', { kind: 'slider', min: 0, max: 5, step: 1 }, 1), below: { control: 'high', by: 1 } },
    control('high', 'High', { kind: 'slider', min: 0, max: 5, step: 1 }, 2),
  ] as ControlDecl[];
  const { store } = designServer(shipped);
  const editor = { controls: pair, sessionStore: store };
  const changed = (await applyChange(editor, [
    { control: 'low', label: 'Low', from: 1, to: 0 },
    { control: 'high', label: 'High', from: 2, to: 2 },
  ]))!;
  const doc = () => store.getState().doc;
  await store
    .getState()
    .submit(createIntent(doc(), [{ op: 'set', control: 'high', targets: 'global', value: 1 }], 'High'));
  expect(canUndo(editor, changed)).toBe(false);
  await undoChange(editor, changed);
  expect(doc().globals).toEqual({ low: 0, high: 1 });
});

const kinds = [
  { id: 'scout', label: 'Scout', group: 'enemy' },
  { id: 'chief', label: 'Chief', group: 'enemy' },
  { id: 'hero', label: 'Hero', group: 'player' },
];
const looks = [control('look.things', 'Colours', { kind: 'looks', kinds }, {})];
const enemies: OfferedStep = {
  ...{ control: 'look.things@group:enemy', label: 'All enemies', from: 'own', to: '#2f6bff' },
};
const chief: OfferedStep = { control: 'look.things@kind:chief', label: 'Chief', from: 'own', to: '#d03030' };
const startWith = (value: object = {}) => {
  const { store } = designServer({ ...shipped, globals: { 'look.things': value } });
  const colours = () => store.getState().doc.globals['look.things'];
  return { store, colours, editor: { controls: looks, sessionStore: store } };
};

describe('the colours of figures', () => {
  it('turns all enemies blue in one step, and back', async () => {
    const { editor, colours, store } = startWith();
    const changed = (await applyChange(editor, [enemies]))!;
    expect(colours()).toEqual({ 'group:enemy': { tint: '#2f6bff' } });
    const line = changeLine({ change: [enemies], changed }, { controls: looks, doc: store.getState().doc });
    expect(line).toEqual({
      is: 'changed',
      parts: [{ label: 'All enemies', to: '#2f6bff', colour: '#2f6bff' }],
    });
    await undoChange(editor, changed);
    expect(colours()).toEqual({});
  });

  // "All" means all, and Undo has to know what each one was.
  it('takes in the one that had a colour of its own, and gives it back', async () => {
    const red = { 'kind:chief': { tint: '#d03030' } };
    const { editor, colours, store } = startWith(red);
    const mixed = chatValue(findSetting(looks, enemies.control)!, store.getState().doc.globals) as string;
    const changed = (await applyChange(editor, [{ ...enemies, from: mixed }]))!;
    expect(colours()).toEqual({ 'group:enemy': { tint: '#2f6bff' } });
    const hero = { ...store.getState().doc.globals['look.things']!, 'kind:hero': { tint: '#111111' } };
    const { doc, submit } = store.getState();
    await submit(createIntent(doc, [{ op: 'set', control: 'look.things', targets: 'global', value: hero }], 'Hero'));
    expect(canUndo(editor, changed)).toBe(true);
    await undoChange(editor, changed);
    // The hero, coloured since, is one of the same setting and stays.
    expect(colours()).toEqual({ ...red, 'kind:hero': { tint: '#111111' } });
  });

  it('offers no Undo after a reload that it could not make', async () => {
    const { editor, colours } = startWith({ 'group:enemy': { tint: '#2f6bff' } });
    const changed = [{ control: enemies.control, from: 'mixed~1', to: '#2f6bff' }];
    expect(canUndo(editor, changed)).toBe(false);
    await undoChange(editor, changed);
    expect(colours()).toEqual({ 'group:enemy': { tint: '#2f6bff' } });
  });
});

describe('a colour for all and one for some', () => {
  it('puts one kind over all, says both, and takes both back', async () => {
    const { editor, colours, store } = startWith();
    const changed = (await applyChange(editor, [chief, enemies]))!;
    expect(colours()).toEqual({ 'group:enemy': { tint: '#2f6bff' }, 'kind:chief': { tint: '#d03030' } });
    const line = changeLine({ change: [chief, enemies], changed }, { controls: looks, doc: store.getState().doc });
    expect(line).toMatchObject({ is: 'changed', parts: [{ colour: '#d03030' }, { colour: '#2f6bff' }] });
    expect(canUndo(editor, changed)).toBe(true);
    await undoChange(editor, changed);
    expect(colours()).toEqual({});
  });

  it('keeps the one that has the wished colour already', async () => {
    const { editor, colours } = startWith({ 'group:enemy': { tint: '#d03030' } });
    const change = [
      { ...enemies, from: '#d03030' },
      { ...chief, from: '#d03030' },
    ];
    expect(await applyChange(editor, change)).toHaveLength(2);
    expect(colours()).toEqual({ 'group:enemy': { tint: '#2f6bff' }, 'kind:chief': { tint: '#d03030' } });
  });

  it('reads a colour in capitals, and loses no other colour over it', async () => {
    const hero = { 'kind:hero': { tint: '#30a030' } };
    const { editor, colours } = startWith(hero);
    expect(await applyChange(editor, [{ ...enemies, to: '#2F6BFF' }, chief])).toHaveLength(2);
    expect(colours()).toEqual({ ...hero, 'group:enemy': { tint: '#2f6bff' }, 'kind:chief': { tint: '#d03030' } });
  });

  it('keeps the one that is to stay in his own colour', async () => {
    const { editor, colours } = startWith();
    expect(await applyChange(editor, [enemies, { ...chief, to: 'own' }])).toHaveLength(2);
    expect(colours()).toEqual({ 'kind:scout': { tint: '#2f6bff' } });
  });

  // The person gave one another colour while the model was thinking: it is another mixture.
  it('leaves a mixture alone that somebody changed since', async () => {
    const { editor, colours, store } = startWith({ 'kind:chief': { tint: '#d03030' } });
    const from = chatValue(findSetting(looks, enemies.control)!, store.getState().doc.globals) as string;
    const value = { 'kind:chief': { tint: '#d03030' }, 'kind:scout': { tint: '#111111' } };
    const { doc, submit } = store.getState();
    await submit(createIntent(doc, [{ op: 'set', control: 'look.things', targets: 'global', value }], 'x'));
    expect(await applyChange(editor, [{ ...enemies, from }])).toBeUndefined();
    expect(colours()).toEqual(value);
  });

  it('takes one back though all have got the same colour since', async () => {
    const { editor, colours } = startWith();
    const changed = (await applyChange(editor, [{ ...chief, to: '#2f6bff' }]))!;
    await applyChange(editor, [{ ...enemies, from: 'x' }], true);
    await undoChange(editor, changed);
    expect(colours()).toEqual({ 'kind:scout': { tint: '#2f6bff' } });
  });

  it('gives the figures their own colours back', async () => {
    const { editor, colours, store } = startWith({ 'group:enemy': { tint: '#2f6bff' } });
    const change = [{ ...enemies, from: '#2f6bff', to: 'own' }];
    const changed = (await applyChange(editor, change))!;
    expect(colours()).toEqual({});
    const line = changeLine({ change, changed }, { controls: looks, doc: store.getState().doc });
    expect(spokenLine(line)).toBe('All enemies: own colour.');
  });
});

describe('Undo beside a reply', () => {
  it('takes back an older change and leaves the later ones, which the top bar can still undo', async () => {
    const { editor, state, speed, byHand } = open();
    const changed = (await applyChange(editor, [faster]))!;
    await byHand('world.gravity', 4);
    await undoChange(editor, changed);
    // The game's own value again, not a copy of it: a later build may ship another one.
    expect(state().doc.globals).toEqual({ 'world.gravity': 4 });
    await state().undo();
    expect(speed()).toBe(3.5);
    await state().redo();
    expect(speed()).toBe(3);
    await state().undo();
    await state().undo();
    expect(state().doc.globals).toEqual({ 'hero.speed': 3.5 });
    expect(state().error).toBeUndefined();
  });

  it('does not take the change that the person has just made instead', async () => {
    const { editor, state, byHand } = open();
    const changed = (await applyChange(editor, [faster]))!;
    const saving = byHand('world.gravity', 4);
    await Promise.resolve();
    await undoChange(editor, changed);
    await saving;
    expect(state().doc.globals).toEqual({ 'world.gravity': 4 });
  });

  it('goes back to the value before the chat, not to one the person passed on the way', async () => {
    const { editor, speed, byHand } = open();
    const changed = (await applyChange(editor, [faster]))!;
    await byHand('hero.speed', 4.5);
    await byHand('hero.speed', 3.5);
    await undoChange(editor, changed);
    expect(speed()).toBe(3);
  });

  it('works after a reload, and not over a newer value', async () => {
    const changed = [{ control: 'hero.speed', from: 3, to: 3.5 }];
    const { editor, state, speed, line, byHand } = open({ ...shipped, globals: { 'hero.speed': 3.5 } });
    expect(state().steps).toBeUndefined();
    await undoChange(editor, changed);
    expect(speed()).toBe(3);
    await byHand('hero.speed', 4.5);
    expect(line([faster], changed)).toMatchObject({ is: 'later' });
    await undoChange(editor, changed);
    expect(speed()).toBe(4.5);
  });

  it('works though one that stayed as it was has been moved since', async () => {
    const { editor, state, speed, byHand } = open();
    const same: OfferedStep = { control: 'world.gravity', label: 'Gravity', from: 2, to: 2 };
    const changed = (await applyChange(editor, [faster, same]))!;
    await byHand('world.gravity', 4);
    await undoChange(editor, changed);
    expect(speed()).toBe(3);
    expect(state().doc.globals['world.gravity']).toBe(4);
  });
});

// Most rules of a match cannot change while it runs. Without a word the person would look for a change in vain.
it('says when a change shows that does not show at once', () => {
  const later = [
    { ...controls[0]!, applies: 'next' },
    { ...controls[1]!, applies: 'next', next: 'Next match' },
    { ...controls[2]!, applies: 'restart' },
  ] as ControlDecl[];
  const change: OfferedStep[] = [
    faster,
    { control: 'world.gravity', label: 'Gravity', from: 2, to: 1 },
    { control: 'sky.weather', label: 'Weather', from: 'sun', to: 'r' },
  ];
  const changed = [3.5, 1, 'r'].map((to, index) => ({
    control: change[index]!.control,
    from: change[index]!.from,
    to,
  }));
  const globals = Object.fromEntries(changed.map(({ control: id, to }) => [id, to]));
  const line = changeLine({ change, changed }, { controls: later, doc: { ...shipped, globals }, next: 'Next floor' });
  expect(spokenLine(line)).toBe('Speed 3 to 3.5 next floor, Gravity 2 to 1 next match, Weather: Rain after a restart.');
});

it('waits for a press where the words only ask', () => {
  for (const asks of [
    ...['How fast am I?', 'Is it faster now?', 'Asset IDs: ["a"]\n\nWas that 3?', '速い？', 'How fast is it?!'],
    ...['what is the speed', 'What does speed do? Thanks', 'What does speed do?\nI forgot.', 'Faster now?'],
    ...['Can you tell me how fast I am?', 'Would you say the speed is too low?'],
  ])
    expect(onlyAsks(asks), asks).toBe(true);
  for (const wish of [
    ...['A bit faster', 'Can you make me faster?', 'Please, could you slow it down?', 'How about a bit faster'],
    ...['Reply to [1]\n> Which one?\n\nMake it faster', 'It is so slow. Make it faster!'],
  ])
    expect(onlyAsks(wish), wish).toBe(false);
});

it('says options and colours in the game’s words, and the line aloud', () => {
  const change: OfferedStep[] = [
    { control: 'sky.weather', label: 'Weather', from: 'sun', to: 'r' },
    { control: 'wall.colour', label: 'Walls', from: '#111111', to: '#2f6bff' },
  ];
  const changed = change.map(({ control, from, to }) => ({ control, from, to: to! }));
  const globals = { 'sky.weather': 'r', 'wall.colour': '#2f6bff' };
  const line = changeLine({ change, changed }, { controls, doc: { ...shipped, globals } });
  expect(line).toEqual({
    is: 'changed',
    parts: [
      { label: 'Weather', to: 'Rain' },
      { label: 'Walls', to: '#2f6bff', colour: '#2f6bff' },
    ],
  });
  expect(spokenLine(line)).toBe('Weather: Rain, Walls changed.');
  expect(spokenLine({ is: 'waiting', parts: [] })).toBe('Not changed yet.');
});
