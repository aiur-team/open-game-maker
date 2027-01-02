import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { DesignDoc, GameManifest, ReapplyReport } from '@ogm/contracts/browser';

import { ReapplyCard } from './ReapplyCard';

const control = (id: string, label: string, widget: object, scope = 'global') => ({
  ...{ id, label, widget, scope, path: `/globals/${id}`, default: 0 },
});
const manifest = {
  controls: [
    control('world.gravity', 'Gravity', { kind: 'slider', min: 0, max: 20, unit: ' m' }),
    control('world.night', 'Night', { kind: 'toggle' }),
    control('world.mood', 'Mood', { kind: 'choice', options: [{ value: 'mood_1', label: 'Calm' }] }),
    control('goblin.speed', 'Speed', { kind: 'slider', min: 0, max: 9 }, 'prefab'),
  ],
  palette: { categories: [], items: [{ prefab: 'goblin_a', label: 'Goblin' }] },
} as unknown as GameManifest;
const goblin = (id: string) => ({ id, prefab: 'goblin_a', props: {} });
const doc = {
  ...{ schemaVersion: 1, globals: { 'level.time': 4 } },
  entities: { e_1: goblin('e_1'), e_2: goblin('e_2'), e_3: goblin('e_3') },
} as unknown as DesignDoc;
const none = { carried: [], renamed: [], needsChoice: [], conflicts: [], dropped: [] };

const open = (parts: object, onConfirm = vi.fn().mockResolvedValue(undefined)) => {
  const report = { ...none, ...parts } as unknown as ReapplyReport;
  render(<ReapplyCard report={report} manifest={manifest} doc={doc} onConfirm={onConfirm} />);
  return onConfirm;
};
const buttons = (name: string) =>
  within(screen.getByRole('group', { name }))
    .getAllByRole('button')
    .map(({ textContent }) => textContent);

afterEach(cleanup);

it('names each setting and both values, keeps the maker’s unless they pick the other, and shows no id', () => {
  const confirm = open({
    carried: ['world.wind@global'],
    renamed: [{ from: 'world.night@global', to: 'level.night@global' }],
    conflicts: [
      { key: 'world.gravity@global', mine: 7, builder: 4 },
      { key: 'level.night@global', mine: true, builder: false },
      { key: 'world.mood@global', mine: 'mood_1', builder: 'mood_2' },
    ],
  });
  expect(buttons('Gravity')).toEqual(['Yours: 7 m', 'New: 4 m']);
  expect(buttons('Night')).toEqual(['Yours: On', 'New: Off']);
  expect(buttons('Mood')).toEqual(['Yours: Calm', 'New']);
  expect(screen.getByRole('dialog').textContent).not.toMatch(/[@_]|wind|no longer/u);
  fireEvent.click(screen.getByRole('button', { name: 'New: Off' }));
  fireEvent.click(screen.getByRole('button', { name: 'Open the new version' }));
  expect(confirm).toHaveBeenCalledWith([
    { key: 'world.gravity@global', choice: 'keep_mine' },
    { key: 'level.night@global', choice: 'use_builder' },
    { key: 'world.mood@global', choice: 'keep_mine' },
  ]);
});

it('offers the nearest allowed value, asks once for all things alike and counts what is lost', () => {
  const speed = (id: string, mine: number) => ({ key: `goblin.speed@${id}`, mine, builder: 2 });
  const confirm = open({
    needsChoice: [
      { key: 'level.time@global', mine: 15, allowed: 10 },
      { key: 'world.mood@global', mine: 'mood_0', allowed: undefined },
    ],
    conflicts: [speed('e_1', 5), speed('e_2', 5), speed('e_3', 6)],
    dropped: [
      { key: 'a.b@global', reason: 'control_removed' },
      { key: 'c.d@global', reason: 'target_removed' },
      { key: 'e.f@global', reason: 'superseded_by_job' },
    ],
  });
  expect(buttons('Level time')).toEqual(['Nearest allowed: 10', 'New: 4']);
  /* The allowed value is the new build's own. */
  expect(buttons('Mood')).toEqual(['New']);
  expect(buttons('Speed, 2 × Goblin')).toEqual(['Yours: 5', 'New: 2']);
  expect(buttons('Speed, Goblin 3')).toEqual(['Yours: 6', 'New: 2']);
  expect(screen.getByText('2 changes no longer fit')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Open the new version' }));
  expect(confirm.mock.calls[0]![0]).toEqual([
    { key: 'goblin.speed@e_1', choice: 'keep_mine' },
    { key: 'goblin.speed@e_2', choice: 'keep_mine' },
    { key: 'goblin.speed@e_3', choice: 'keep_mine' },
    { key: 'level.time@global', choice: 'use_allowed' },
    { key: 'world.mood@global', choice: 'discard' },
  ]);
});

it('says so when the version could not be opened, and can be tried again', async () => {
  const conflicts = [{ key: 'world.gravity@global', mine: 7, builder: 4 }];
  const confirm = open({ conflicts }, vi.fn().mockRejectedValue(new Error('offline')));
  fireEvent.click(screen.getByRole('button', { name: 'Open the new version' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('could not be opened');
  expect(screen.getByRole('button', { name: 'Open the new version' })).toBeEnabled();
  expect(confirm).toHaveBeenCalledOnce();
});
