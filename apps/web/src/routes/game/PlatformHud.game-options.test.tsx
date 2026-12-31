import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';

import type { GameManifest } from '@ogm/contracts/browser';

import { dispatchGamepadEscape } from '../../lib/input/gamepad';
import { PlatformHud } from './PlatformHud';
import { frameHarness, saveContext } from './PlatformHud.test-harness';

afterEach(() => {
  vi.restoreAllMocks();
  cleanup();
  document.body.replaceChildren();
});

/* A run starts with the options the game asked for; Play must answer only after the picked values reach the game. */
it('shows the run-start sheet, sends picks before Play, and answers Play', async () => {
  localStorage.clear();
  const test = frameHarness();
  const close = vi.fn();
  const options: NonNullable<GameManifest['gameOptions']> = [
    { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
    {
      id: 'run-style',
      label: 'Pieces',
      kind: 'choice',
      default: 'tetromino',
      choices: [
        { value: 'tetromino', label: 'Blocks' },
        { value: 'colour-pair', label: 'Blobs' },
      ],
    },
    { id: 'starting-level', label: 'Starting level', kind: 'number', default: 1, min: 1, max: 10, step: 1 },
  ];
  render(
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        gameOptions={options}
        runOptions={{ title: 'Endless', options: ['starting-level', 'run-style', 'missing'] }}
        onRunOptionsClose={close}
        onResume={vi.fn()}
      />
    </MemoryRouter>,
  );
  const sheet = screen.getByRole('dialog', { name: 'Endless' });
  expect(sheet).toBeVisible();
  expect(screen.queryByLabelText('Hints')).toBeNull();
  expect(screen.getByRole('button', { name: 'Lower starting level' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Blobs' }));
  fireEvent.click(screen.getByRole('button', { name: 'Higher starting level' }));
  await waitFor(() =>
    expect(test.frame.setSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ gameOptions: { 'run-style': 'colour-pair', 'starting-level': 2 } }),
    ),
  );
  expect(close).not.toHaveBeenCalled();
  const play = screen.getByRole('button', { name: 'Play' });
  expect(play).toHaveTextContent(/^$/);
  fireEvent.click(play);
  expect(close).toHaveBeenCalledWith(true);
  expect(JSON.parse(localStorage.getItem('ogm.game-options.v2.game') ?? '{}')).toMatchObject({ 'starting-level': 2 });
  localStorage.clear();
});
it('takes from the old store only the values off their default', () => {
  localStorage.clear();
  localStorage.setItem('ogm.game-options.game', JSON.stringify({ hints: true, 'sound-on': false }));
  const test = frameHarness();
  const options: NonNullable<GameManifest['gameOptions']> = [
    { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
    { id: 'sound-on', label: 'Sound on', kind: 'toggle', default: true },
  ];
  render(
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        gameOptions={options}
        onResume={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(test.frame.setSettings).toHaveBeenLastCalledWith(
    expect.objectContaining({ gameOptions: { 'sound-on': false } }),
  );
  localStorage.clear();
});
it('confirms the values the run-start sheet showed when Play is pressed unchanged, before answering', () => {
  localStorage.clear();
  const test = frameHarness();
  const close = vi.fn(() =>
    expect(test.frame.setSettings).toHaveBeenLastCalledWith(
      expect.objectContaining({ gameOptions: { 'starting-level': 1 } }),
    ),
  );
  render(
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        gameOptions={[
          { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
          { id: 'starting-level', label: 'Starting level', kind: 'number', default: 1, min: 1, max: 10, step: 1 },
        ]}
        runOptions={{ title: 'Endless', options: ['starting-level'] }}
        onRunOptionsClose={close}
        onResume={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(test.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ gameOptions: {} }));
  fireEvent.click(screen.getByRole('button', { name: 'Play' }));
  expect(close).toHaveBeenCalledWith(true);
  expect(JSON.parse(localStorage.getItem('ogm.game-options.v2.game') ?? '{}')).toEqual({ 'starting-level': 1 });
  localStorage.clear();
});
/* A default the player never chose must not reach the game, or it overwrites the game's own saved pick (#4491). */
it('sends and stores only the options the player set', async () => {
  localStorage.clear();
  const options: NonNullable<GameManifest['gameOptions']> = [
    { id: 'hints', label: 'Hints', kind: 'toggle', default: true },
    { id: 'sound-on', label: 'Sound on', kind: 'toggle', default: true },
  ];
  const hud = (frame: ReturnType<typeof frameHarness>['frame']) => (
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={frame}
        gameId="game"
        open
        paused={false}
        saveContext={saveContext}
        saves={false}
        gameOptions={options}
        onResume={vi.fn()}
      />
    </MemoryRouter>
  );
  const test = frameHarness();
  const view = render(hud(test.frame));
  expect(test.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ gameOptions: {} }));
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByText('Game options'));
  expect(screen.getByLabelText('Sound on')).toBeChecked();
  fireEvent.click(screen.getByLabelText('Hints'));
  await waitFor(() =>
    expect(test.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ gameOptions: { hints: false } })),
  );
  expect(JSON.parse(localStorage.getItem('ogm.game-options.v2.game') ?? '{}')).toEqual({ hints: false });
  view.unmount();
  const next = frameHarness();
  render(hud(next.frame));
  expect(next.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ gameOptions: { hints: false } }));
  localStorage.clear();
});
it('answers a run-start request naming no declared option so the game falls back', () => {
  const test = frameHarness();
  const close = vi.fn();
  render(
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={test.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        gameOptions={[]}
        runOptions={{ title: 'Endless', options: ['missing'] }}
        onRunOptionsClose={close}
        onResume={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(close).toHaveBeenCalledWith(false);
});
it('lets controller Start cancel Run Options after the Play button loses focus', () => {
  const { frame } = frameHarness();
  const close = vi.fn();
  render(
    <PlatformHud
      build="draft"
      frame={frame}
      gameId="game"
      paused={false}
      saveContext={saveContext}
      saves={false}
      gameOptions={[{ id: 'hints', label: 'Hints', kind: 'toggle', default: true }]}
      runOptions={{ title: 'Endless', options: ['hints'] }}
      onRunOptionsClose={close}
      onResume={vi.fn()}
    />,
  );
  screen.getByRole('button', { name: 'Play' }).blur();
  expect(document.activeElement).toBe(document.body);

  act(() => expect(dispatchGamepadEscape()).toBe(true));

  expect(close).toHaveBeenCalledExactlyOnceWith(false);
});
it('keeps Tab inside the run-start sheet', () => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList);
  render(
    <PlatformHud
      build="draft"
      frame={frameHarness().frame}
      gameId="game"
      paused={false}
      saveContext={saveContext}
      saves={false}
      gameOptions={[{ id: 'hints', label: 'Hints', kind: 'toggle', default: true }]}
      runOptions={{ title: 'Endless', options: ['hints'] }}
      onRunOptionsClose={vi.fn()}
      onResume={vi.fn()}
    />,
  );
  const play = screen.getByRole('button', { name: 'Play' });
  const hints = screen.getByRole('switch', { name: 'Hints' });
  expect(play).toHaveFocus();
  fireEvent.keyDown(play, { key: 'Tab' });
  expect(hints).toHaveFocus();
  fireEvent.keyDown(hints, { key: 'Tab', shiftKey: true });
  expect(play).toHaveFocus();
});
it('shows settings during live room play and persists game switches', async () => {
  localStorage.clear();
  const test = frameHarness();
  const options = [{ id: 'hints', label: 'Hints', kind: 'toggle' as const, default: true }];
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
        onResume={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(test.frame.pause).not.toHaveBeenCalled();
  expect(test.frame.setSettings).toHaveBeenCalledWith(expect.objectContaining({ gameOptions: {} }));
  fireEvent.click(screen.getByRole('button', { name: 'More' }));
  fireEvent.click(screen.getByText('Game options'));
  fireEvent.click(screen.getByLabelText('Hints'));
  await waitFor(() =>
    expect(test.frame.setSettings).toHaveBeenLastCalledWith(expect.objectContaining({ gameOptions: { hints: false } })),
  );
  view.unmount();
  const next = frameHarness();
  render(
    <MemoryRouter>
      <PlatformHud
        build="draft"
        frame={next.frame}
        gameId="game"
        paused={false}
        saveContext={saveContext}
        saves={false}
        gameOptions={options}
        onResume={vi.fn()}
      />
    </MemoryRouter>,
  );
  expect(next.frame.setSettings).toHaveBeenCalledWith(expect.objectContaining({ gameOptions: { hints: false } }));
  localStorage.clear();
});
