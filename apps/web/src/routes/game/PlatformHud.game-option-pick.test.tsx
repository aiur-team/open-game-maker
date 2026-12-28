import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import type { GameManifest } from '@ogm/contracts/browser';

import { PlatformHud } from './PlatformHud';
import { frameHarness, saveContext } from './PlatformHud.test-harness';

/* The player's latest pick wins, on the Game options page or in the game (#4500). */
const options: NonNullable<GameManifest['gameOptions']> = [
  {
    id: 'run-style',
    label: 'Pieces',
    kind: 'choice',
    default: 'colour-pair',
    choices: [
      { value: 'tetromino', label: 'Blocks' },
      { value: 'colour-pair', label: 'Blobs' },
    ],
  },
  { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
];
const stored = () => JSON.parse(localStorage.getItem('ogm.game-options.v2.game') ?? '{}') as Record<string, unknown>;

function mount() {
  const test = frameHarness();
  const view = render(
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        open
        paused={false}
        saveContext={saveContext}
        saves={false}
        gameOptions={options}
        onResume={() => {}}
      />
    </MemoryRouter>,
  );
  return { ...test, view };
}
const openOptions = () => {
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByText('Game options'));
};

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
  localStorage.clear();
});

it('keeps a pick made in the game over an earlier one on the Game options page, and shows it there', async () => {
  localStorage.clear();
  const first = mount();
  openOptions();
  fireEvent.change(screen.getByLabelText('Pieces'), { target: { value: 'tetromino' } });
  await waitFor(() => expect(stored()).toEqual({ 'run-style': 'tetromino' }));
  act(() => first.event('gameOption', { id: 'run-style', value: 'colour-pair' }));
  expect(stored()).toEqual({ 'run-style': 'colour-pair' });
  first.view.unmount();

  const next = mount();
  expect(next.frame.setSettings).toHaveBeenLastCalledWith(
    expect.objectContaining({ gameOptions: { 'run-style': 'colour-pair' } }),
  );
  openOptions();
  expect(screen.getByLabelText('Pieces')).toHaveValue('colour-pair');
});

it('keeps a change on the page made after a pick in the game', async () => {
  localStorage.clear();
  const first = mount();
  act(() => first.event('gameOption', { id: 'run-style', value: 'tetromino' }));
  openOptions();
  fireEvent.change(screen.getByLabelText('Pieces'), { target: { value: 'colour-pair' } });
  await waitFor(() => expect(stored()).toEqual({ 'run-style': 'colour-pair' }));
  first.view.unmount();
  const next = mount();
  expect(next.frame.setSettings).toHaveBeenLastCalledWith(
    expect.objectContaining({ gameOptions: { 'run-style': 'colour-pair' } }),
  );
});

it('ignores a reported pick the manifest does not declare or allow, and stores only what was set', () => {
  localStorage.clear();
  const test = mount();
  act(() => test.event('gameOption', { id: 'run-style', value: 'triangles' }));
  act(() => test.event('gameOption', { id: 'speed', value: 3 }));
  act(() => test.event('gameOption', { id: 'hints', value: 'yes' }));
  expect(stored()).toEqual({});
  act(() => test.event('gameOption', { id: 'hints', value: false }));
  expect(stored()).toEqual({ hints: false });
});

it('does not send back or store again a pick it already holds', () => {
  localStorage.clear();
  const test = mount();
  act(() => test.event('gameOption', { id: 'run-style', value: 'tetromino' }));
  const sent = vi.mocked(test.frame.setSettings).mock.calls.length;
  localStorage.removeItem('ogm.game-options.v2.game');
  act(() => test.event('gameOption', { id: 'run-style', value: 'tetromino' }));
  expect(vi.mocked(test.frame.setSettings).mock.calls.length).toBe(sent);
  expect(localStorage.getItem('ogm.game-options.v2.game')).toBeNull();
});

/* A device where the player set nothing yet: the game says what its save holds (issue 4514). */
it('shows what the save holds without storing it or sending it back', () => {
  const test = mount();
  const sent = vi.mocked(test.frame.setSettings).mock.calls.length;
  act(() => test.event('gameOptionSaved', { id: 'run-style', value: 'tetromino' }));
  act(() => test.event('gameOptionSaved', { id: 'hints', value: 'yes' }));
  openOptions();
  expect(screen.getByLabelText('Pieces')).toHaveValue('tetromino');
  expect(screen.getByLabelText('Hints')).toBeChecked();
  expect(stored()).toEqual({});
  expect(vi.mocked(test.frame.setSettings).mock.calls.length).toBe(sent);
});

it('makes the manifest default a choice when the player picks it over what the save holds', () => {
  const test = mount();
  act(() => test.event('gameOptionSaved', { id: 'run-style', value: 'tetromino' }));
  openOptions();
  fireEvent.change(screen.getByLabelText('Pieces'), { target: { value: 'colour-pair' } });
  expect(screen.getByLabelText('Pieces')).toHaveValue('colour-pair');
  expect(stored()).toEqual({ 'run-style': 'colour-pair' });
  expect(test.frame.setSettings).toHaveBeenLastCalledWith(
    expect.objectContaining({ gameOptions: { 'run-style': 'colour-pair' } }),
  );
});

it('keeps showing what the player set on this device over what the save holds', () => {
  const test = mount();
  act(() => test.event('gameOption', { id: 'run-style', value: 'colour-pair' }));
  act(() => test.event('gameOptionSaved', { id: 'run-style', value: 'tetromino' }));
  openOptions();
  expect(screen.getByLabelText('Pieces')).toHaveValue('colour-pair');
});
