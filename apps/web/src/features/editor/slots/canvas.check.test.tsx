import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SceneDoc, SceneFields } from '@ogm/contracts/browser';
import type { SceneFindings } from '@ogm/contracts/browser';

const api = vi.hoisted(() => ({ getEditorScene: vi.fn(), getEditorScenes: vi.fn(), saveEditorScene: vi.fn() }));
const shell = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));
vi.mock('../api', () => api);
vi.mock('../shell', () => ({ useEditorShell: () => shell.current }));

import { record, undo } from '../map/edit';
import { MapReason } from '../map/MapReason';
import { refusedNow } from '../scenes/scene-note';
import { readScene, saveScene, sceneWork, setSceneDrawing, setSceneSettings, useSceneWork } from '../scenes/scene-work';
import SceneCheck from './canvas.check';

let count = 0;
let hall: string;
const doc = (pieces: number): SceneDoc => ({
  ...{ schemaVersion: 1 as const, game: 'game', scene: hall, packAdapter: 'models-3d', hd2d: {} },
  layers: { objects: { kind: 'objects', order: 0 } },
  objects: Object.fromEntries(
    Array.from({ length: pieces }, (_, x) => [`p${x}`, { asset: 'tile', layer: 'objects', pose: { x, y: 0 } }]),
  ),
});
const pieces = (drawn: SceneDoc) => Object.keys(drawn.objects).length;
function draw(many: number) {
  const drawing = sceneWork('game', hall).drawing!;
  act(() => setSceneDrawing('game', hall, { ...drawing, history: record(drawing.history, doc(many)) }));
}
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

const map = {
  ...{ id: 'map', label: 'Map', icon: 'map-folded' },
  subcategories: [
    {
      ...{ id: 'scenes', label: 'Scenes', kind: 'scenes', pool: { label: 'Rooms' } },
      fields: [{ id: 'type', label: 'Type', kind: 'choice', options: [], default: 'room' }],
    },
  ],
};

/** The game's check, which takes as long as the test says. */
type Answer = SceneFindings | undefined;
const waiting: { pieces: number; fields: SceneFields; answer(found: Answer): void; fail(): void }[] = [];
const checkScene = vi.fn((drawn: SceneDoc, fields: SceneFields) => {
  return new Promise<Answer>((answer, fail) =>
    waiting.push({ pieces: pieces(drawn), fields, answer, fail: () => fail(new Error('timeout')) }),
  );
});
const asked = () => waiting.map((question) => question.pieces);
const answer = async (found: Answer) => {
  await act(async () => waiting.at(-1)!.answer(found));
};

function Reason() {
  const { found } = useSceneWork('game', hall);
  return (
    <>
      <MapReason>{found?.refused}</MapReason>
      <i data-testid="marks">{JSON.stringify(found?.at ?? [])}</i>
    </>
  );
}
function open(over: { playing?: boolean; supports?: boolean } = {}) {
  const look = ({ playing = false, supports = true }: typeof over) => {
    shell.current = {
      ...{ gameId: 'game', scene: hall, playing },
      editor: { manifest: { editorCategories: [map] }, frame: { supports: () => supports, checkScene } },
    };
    return (
      <QueryClientProvider client={client}>
        <SceneCheck />
        <Reason />
      </QueryClientProvider>
    );
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(look(over));
  return { show: (next: typeof over) => view.rerender(look(next)) };
}
const reason = () => screen.getByRole('status').textContent;
const listed = (more: object = {}) => ({
  ...{ id: hall, rev: 1, author: 'u', updatedAt: '', agents: {}, fields: { type: 'room' } },
  ...{ inPool: false, checked: true, ...more },
});

beforeEach(async () => {
  vi.useFakeTimers();
  hall = `hall-${++count}`;
  waiting.length = 0;
  checkScene.mockClear();
  api.getEditorScene.mockResolvedValue({ rev: 1, doc: doc(1), author: null, sprites: {} });
  api.getEditorScenes.mockResolvedValue({ scenes: [listed()] });
  await readScene('game', hall);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

/* Wrong marks are worse than none. */
it('asks once more after two changes during one question, and only the last drawing counts', async () => {
  open();
  await wait(500);
  expect(waiting[0]).toMatchObject({ pieces: 1, fields: { type: 'room' } });
  draw(2);
  await wait(500);
  draw(3);
  await wait(500);
  expect(asked(), 'one question at a time').toEqual([1]);
  await act(async () => waiting[0]!.answer({ refused: 'old', at: [{ x: 0, y: 0 }] }));
  expect(reason()).toBe('');
  expect(asked()).toEqual([1, 3]);
  await answer({ refused: 'part of it is closed off', at: [{ x: 2, y: 0 }] });
  expect(reason()).toBe('part of it is closed off');
  expect(screen.getByTestId('marks').textContent).toBe('[{"x":2,"y":0}]');
  await wait(2_000);
  expect(asked()).toEqual([1, 3]);
});

/* Nine waiting messages end a game. */
it('asks once after a stroke over many cells', async () => {
  open();
  await wait(500);
  await answer({});
  for (let cell = 2; cell <= 20; cell++) {
    draw(cell);
    await wait(50);
  }
  await wait(500);
  expect(asked()).toEqual([1, 20]);
});

it('goes by the settings that are open, and asks again when they change', async () => {
  open();
  await wait(500);
  await answer({});
  act(() => setSceneSettings('game', hall, { name: 'Hall' }));
  await wait(500);
  expect(asked(), 'a name is nothing to check').toHaveLength(1);
  act(() => setSceneSettings('game', hall, { fields: { type: 'dressing' } }));
  await wait(500);
  expect(waiting.at(-1)!.fields).toMatchObject({ type: 'dressing' });
});

it('never asks a build that has no check, nor one that plays', async () => {
  const { show } = open({ supports: false });
  await wait(1_000);
  show({ playing: true });
  await wait(1_000);
  expect(checkScene).not.toHaveBeenCalled();
  expect(reason()).toBe('');
});

it('takes the marks away for play and when the game gives no answer', async () => {
  const { show } = open();
  await wait(500);
  await answer({ refused: 'no doorway' });
  expect(reason()).toBe('no doorway');
  show({ playing: true });
  expect(reason()).toBe('');
  show({});
  await wait(500);
  await answer({ refused: 'no doorway' });
  draw(2);
  await wait(500);
  await act(async () => waiting.at(-1)!.fail());
  expect(reason()).toBe('');
});

it('finds nothing wrong with a scene that was only just started', async () => {
  const drawing = sceneWork('game', hall).drawing!;
  setSceneDrawing('game', hall, { ...drawing, history: record(drawing.history, doc(0)) });
  open();
  await wait(1_000);
  expect(checkScene).not.toHaveBeenCalled();
  act(() => setSceneSettings('game', hall, { inPool: true }));
  await wait(500);
  await answer({ refused: 'empty' });
  expect(reason()).toBe('empty');
});

/* The quick look and the slow one say different things. Neither may hide the other. */
it('says at once what the drawing lacks, and after saving what only the whole check knows', async () => {
  open();
  await wait(500);
  const note = (refused?: string) => refusedNow(refused, { rev: 1 }, sceneWork('game', hall));
  await answer({ refused: 'no doorway' });
  expect(note("doesn't fit floor 2")).toBe('no doorway');
  draw(2);
  expect(note("doesn't fit floor 2")).toBe('not checked yet');
  await wait(500);
  await answer({});
  expect(note("doesn't fit floor 2"), 'it may fit now').toBe('not checked yet');
  act(() =>
    setSceneDrawing('game', hall, {
      ...sceneWork('game', hall).drawing!,
      history: undo(sceneWork('game', hall).drawing!.history),
    }),
  );
  await wait(500);
  await answer({});
  expect(note("doesn't fit floor 2")).toBe("doesn't fit floor 2");
  expect(reason()).toBe('');
});

it('saves a drawing that the game refuses', async () => {
  open();
  draw(2);
  await wait(500);
  await answer({ refused: 'no doorway' });
  api.saveEditorScene.mockResolvedValue({ rev: 2, doc: doc(2), saved: true });
  expect(await act(() => saveScene('game', hall))).toBe(true);
});
