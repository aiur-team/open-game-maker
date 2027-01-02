import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { removeContextPart, sendsContext, takeContext, useContextChips } from '../../build-chat/context-draft';
import { pieceOf } from '../map/edit';
import { selectPieces } from '../map/open-map';
import { AssetCards } from '../place/AssetCards';
import { openEditor, stubAssets } from '../place/place.testing';
import { PlaceLayer } from '../place/PlaceLayer';
import { CRATE, canvas, openScene, present, stubMap, wait } from '../place/scene.testing';
import { clearPointing, togglePoint } from '../point/point-store';
import { ChatContext } from './ChatContext';

vi.mock('../../energy/api', () => ({ useEnergy: () => ({ data: undefined }) }));
vi.mock('../../../lib/api/session', () => ({
  useSession: () => ({ data: { user: { id: 'creator' } }, isPending: false }),
}));

const chatKey = 'chat';
function Chips() {
  return <output>{JSON.stringify(useContextChips(chatKey).map(({ label, image }) => [label, image]))}</output>;
}
const slots = { assets: AssetCards, layers: [PlaceLayer, ChatContext, Chips] };
const shown = () => JSON.parse(document.querySelector('output')!.textContent!) as [string, string?][];
const names = () => shown().map(([label]) => label);
/** Sends, and gives the picture that went with the message. */
const sent = async () => {
  let taken!: Promise<File | undefined> | undefined;
  act(() => {
    const { picture, goes } = takeContext(chatKey);
    taken = picture?.();
    goes();
  });
  return taken;
};

const webp = (text: string) => `data:image/webp;base64,${btoa(text)}`;
const textOf = (file: File) =>
  new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.readAsText(file);
  });
/** A running game in its editor, which answers with this. */
function openGame(picture = vi.fn(async (): Promise<string | undefined> => webp('now')), at?: string) {
  const supports = (name: string) => name === 'picture';
  const editor = openEditor({ slots, chatKey, running: { supports, picture }, at });
  const select = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Chief' }));
    fireEvent.click(screen.getByRole('application'), { clientX: 200, clientY: 244 });
    await waitFor(() => expect(names()).toContain('Chief'));
  };
  return { ...editor, picture, select };
}

beforeEach(() => {
  sendsContext(chatKey);
  localStorage.clear();
  stubAssets();
  let urls = 0;
  URL.createObjectURL = vi.fn(() => `blob:${(urls += 1)}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  act(() => clearPointing());
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('goes with a message about a selected thing, as the game is when it is sent', async () => {
  const { picture, select } = openGame();
  await act(async () => {});
  expect(picture).not.toHaveBeenCalled();
  expect(await sent()).toBeUndefined();
  await select();
  await waitFor(() => expect(shown()).toContainEqual(['Picture', 'blob:1']));
  picture.mockResolvedValueOnce(webp('at the press'));
  const file = (await sent())!;
  expect([file.name, file.type, await textOf(file)]).toEqual(['game-view.webp', 'image/webp', 'at the press']);
  /* One for the chip and one for the message. */
  expect(picture).toHaveBeenCalledTimes(2);
});

it('is not taken once it was taken off, until the next message', async () => {
  const { picture, select } = openGame();
  await select();
  await waitFor(() => expect(names()).toContain('Picture'));
  picture.mockClear();
  act(() => removeContextPart(chatKey, 'picture'));
  expect(names()).not.toContain('Picture');
  /* Nor does it come back by itself with another thing. */
  act(() => togglePoint({ canvas: 'level', kind: 'door', id: 'door-1' }));
  expect(names()).not.toContain('Picture');
  expect(await sent()).toBeUndefined();
  expect(picture).not.toHaveBeenCalled();
  await waitFor(() => expect(names()).toContain('Picture'));
});

it('goes with its subject, and never by itself', async () => {
  const { select } = openGame();
  await select();
  await waitFor(() => expect(names()).toContain('Picture'));
  act(() => removeContextPart(chatKey, 'selected'));
  expect(names()).not.toContain('Picture');
  expect(await sent()).toBeUndefined();
});

it('asks a game in a room for nothing, and shows no chip', async () => {
  const { picture, sessionStore } = openGame(undefined, '/g/game?room=r1');
  act(() => togglePoint({ canvas: 'level', kind: 'door', id: 'door-1' }));
  await act(async () => void sessionStore);
  expect(names()).toContain('door');
  expect(names()).not.toContain('Picture');
  expect(await sent()).toBeUndefined();
  expect(picture).not.toHaveBeenCalled();
});

it('has no chip in a build that gives none, or whose first one was empty', async () => {
  const { picture, select } = openGame(vi.fn(async () => undefined));
  await select();
  await waitFor(() => expect(picture).toHaveBeenCalled());
  await waitFor(() => expect(names()).not.toContain('Picture'));
  cleanup();
  const older = vi.fn();
  openEditor({ slots, chatKey, running: { supports: () => false, picture: older } });
  act(() => togglePoint({ canvas: 'level', kind: 'door', id: 'door-1' }));
  await act(async () => {});
  expect(names()).not.toContain('Picture');
  expect(older).not.toHaveBeenCalled();
});

it('is given up after 700 ms', async () => {
  const { picture, select } = openGame();
  await select();
  await waitFor(() => expect(names()).toContain('Picture'));
  vi.useFakeTimers();
  picture.mockReturnValueOnce(new Promise(() => {}));
  const done = vi.fn();
  void sent().then(done);
  await act(() => vi.advanceTimersByTimeAsync(699));
  expect(done).not.toHaveBeenCalled();
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(done).toHaveBeenCalledWith(undefined);
});

/** jsdom draws nothing: what is drawn where, in the picture that is made. */
function stubDrawing(type = 'image/webp') {
  const drawn = { sizes: [] as number[][], marks: [] as unknown[][], from: [] as unknown[] };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (this.isConnected) return null;
    return {
      ...{ fillRect: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn() },
      drawImage: (source: unknown) => {
        drawn.sizes.push([this.width, this.height]);
        drawn.from.push(source);
      },
      fillText: (...text: unknown[]) => drawn.marks.push(text),
    } as unknown as null;
  });
  const made = vi
    .spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementation((done, asked) => done(new Blob(['map'], { type: asked === 'image/webp' ? type : asked })));
  return { ...drawn, made };
}

/* A game may answer neither `pick` nor `screenToWorld`: what was pointed at is only a place in its picture. */
it('has the number of a spot where it was tapped', async () => {
  openGame();
  act(() => togglePoint({ canvas: 'level', kind: 'door', id: 'door-1' }));
  act(() => togglePoint({ spot: null, screen: [0.25, 0.5] }));
  await waitFor(() => expect(names()).toEqual(['door', 'Spot', 'Picture']));
  const close = vi.fn();
  const size = { width: 400, height: 800 };
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ ...size, close })),
  );
  const { marks, sizes } = stubDrawing();
  const file = await sent();
  expect(file?.name).toBe('game-view.webp');
  /* As tall as the phone it was played on: the picture says the shape of the screen. */
  expect(sizes).toEqual([[384, 768]]);
  expect(marks).toEqual([['2', 96, 384]]);
  expect(close).toHaveBeenCalled();
});

it.each([
  ['image/webp', 'image/webp'],
  /* Safari. */
  ['image/png', 'image/jpeg'],
])('is the map while a scene is open, and the game is not asked (%s)', async (made, type) => {
  const crate = { asset: CRATE, layer: 'props', pose: { x: 1, y: 0 } };
  stubMap({ objects: { 'crate-1': crate } as never });
  const picture = vi.fn(async () => webp('game'));
  await openScene({ slots, chatKey, running: { supports: () => true, picture } });
  const map = canvas() as HTMLCanvasElement;
  const { from, sizes } = stubDrawing(made);
  await act(async () => selectPieces([pieceOf(present(), 'object:crate-1')!]));
  await wait(10);
  await waitFor(() => expect(names()).toContain('Picture'));
  [map.width, map.height] = [1600, 3200];
  from.length = sizes.length = 0;
  const file = (await sent())!;
  expect([file.name, file.type]).toEqual(['game-view.webp', type]);
  expect(from).toEqual([map]);
  expect(sizes).toEqual([[384, 768]]);
  expect(picture).not.toHaveBeenCalled();
});
