import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { SceneStarts } from './SceneStarts';
import { newEditorScene } from './scene-api';
import { sceneWork } from './scene-work';
import { startScene } from './start-scene';

vi.mock('./scene-api', async (original) => ({ ...(await original<object>()), newEditorScene: vi.fn() }));

afterEach(cleanup);

const category = { id: 'rooms', label: 'Rooms', icon: 'map', canvas: 'map', subcategories: [] } as never;
const starts = { tiles: {}, shapes: [{ id: 'hall', label: 'Hall', rows: ['##'] }] };
const pick = async (from: typeof starts & { fields?: Record<string, unknown> }, scene: string) => {
  vi.mocked(newEditorScene).mockResolvedValue({ rev: 1, doc: { scene } } as never);
  const started = vi.fn((start: Parameters<typeof startScene>[1]) => void startScene('game', start));
  render(<SceneStarts category={category} starts={from} disabled={false} onStart={started} />);
  fireEvent.click(screen.getByRole('button', { name: 'Empty' }));
  await waitFor(() => expect(newEditorScene).toHaveBeenLastCalledWith('game', { name: '' }));
  await started.mock.results[0]!.value;
};

it("gives a scene started from Empty the game's start values (#5310)", async () => {
  await pick({ ...starts, fields: { use: 'inspiration' } }, 'scene-new');
  await waitFor(() => expect(sceneWork('game', 'scene-new').settings).toEqual({ fields: { use: 'inspiration' } }));
  // A scene that was there before keeps its own.
  expect(sceneWork('game', 'scene-old').settings).toBeUndefined();
});

it('leaves it without values where the game names none', async () => {
  await pick(starts, 'scene-plain');
  expect(sceneWork('game', 'scene-plain').settings).toBeUndefined();
});
