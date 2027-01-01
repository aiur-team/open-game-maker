import { act, fireEvent, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';

import { declare, move, open, slider } from './settings.testing';

const slide = (min: number, max: number, step: number) => ({ kind: 'slider', min, max, step });
/** An adventure that gets kinder. */
const adventure = [
  declare('hero.hearts', 'Hearts', slide(1, 9, 1), 5),
  declare('hero.damagetaken', 'Damage taken', slide(25, 200, 25), 100),
];
const mercy = {
  ...{ id: 'mercy', label: 'Mercy' },
  targets: [
    { control: 'hero.hearts', from: 3, to: 9 },
    { control: 'hero.damagetaken', from: 100, to: 25 },
  ],
};
/** A racing game where one dial makes everything faster, from its next start on. */
const race = [
  declare('car.speed', 'Car', slide(0.5, 2, 0.1), 1, { applies: 'restart' }),
  declare('belt.speed', 'Belt', slide(10, 90, 10), 30, { applies: 'restart' }),
];
const pace = {
  ...{ id: 'pace', label: 'Pace' },
  targets: [
    { control: 'car.speed', from: 0.5, to: 1.5 },
    { control: 'belt.speed', from: 10, to: 50 },
  ],
};
const set = (control: string, value: number) => ({ op: 'set', control, targets: 'global', value });
const drag = (name: string, ...steps: number[]) => {
  fireEvent.pointerDown(slider(name), { pointerId: 1 });
  steps.forEach((step) => move(name, step));
};
const release = (name: string) => fireEvent.pointerUp(slider(name), { pointerId: 1 });

it('moves its values together, in sight, and saves them as one step', () => {
  const { onCommands, applyDesign } = open(adventure, {}, {}, { dials: [mercy] });
  drag('Mercy', 12, 10);
  expect([slider('Hearts').value, slider('Damage taken').value]).toEqual(['6', '75']);
  expect(applyDesign.mock.lastCall![1].globals).toEqual({ 'hero.hearts': 6, 'hero.damagetaken': 75 });
  expect(onCommands).not.toHaveBeenCalled();
  release('Mercy');
  expect(onCommands.mock.calls).toEqual([[[set('hero.hearts', 6), set('hero.damagetaken', 75)], 'Mercy']]);
});

/* A game that starts over at every step of a drag can't be judged. */
it('waits for the end of the drag where the values count from a restart', () => {
  const { onCommands, applyDesign } = open(race, {}, {}, { dials: [pace] });
  expect(slider('Pace').value).toBe('10');
  drag('Pace', 15, 20);
  expect(applyDesign).not.toHaveBeenCalled();
  release('Pace');
  expect(onCommands.mock.calls).toEqual([[[set('car.speed', 1.5), set('belt.speed', 50)], 'Pace']]);
});

/* Looking must not change a game, and a mix made by hand is the maker's. */
it('says that it is off its line, and leaves the values alone', () => {
  const globals = { 'hero.hearts': 6, 'hero.damagetaken': 200 };
  const { onCommands, applyDesign } = open(adventure, globals, {}, { dials: [mercy] });
  expect(slider('Mercy')).toHaveAttribute('aria-valuetext', 'Off its line');
  fireEvent.focus(slider('Mercy'));
  fireEvent.blur(slider('Mercy'));
  expect(onCommands).not.toHaveBeenCalled();
  expect(applyDesign).not.toHaveBeenCalled();
});

/* 9 and 10 set the same values. The thumb would jump away from the finger. */
it('stays where the finger left it, and goes back with Undo', async () => {
  const editor = open(adventure, { 'hero.hearts': 3 }, {}, { dials: [mercy] });
  const before = slider('Mercy').value;
  drag('Mercy', 9);
  release('Mercy');
  expect(slider('Mercy').value).toBe('9');
  act(() =>
    editor.sessionStore.setState({ doc: { schemaVersion: 1, globals: { 'hero.hearts': 3 }, entities: {} } as never }),
  );
  editor.update();
  await waitFor(() => expect(slider('Mercy').value).toBe(before));
});
