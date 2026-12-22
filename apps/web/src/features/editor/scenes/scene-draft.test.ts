import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { SceneDoc } from '@ogm/contracts/browser';

const api = vi.hoisted(() => ({ getEditorScene: vi.fn(), saveEditorScene: vi.fn() }));
vi.mock('../api', () => api);
vi.mock('../../../lib/notify/slice', () => ({ pushToast: vi.fn() }));

import { record, undo } from '../map/edit';

/** The scene with this many torches, so that two drawings of it are easy to tell apart. */
const doc = (torches: number, schemaVersion = 1) =>
  ({
    ...{ schemaVersion, game: 'game', scene: 'hall', packAdapter: 'models-3d', hd2d: {} },
    layers: { objects: { kind: 'objects', order: 0 } },
    objects: Object.fromEntries(
      Array.from({ length: torches }, (_, x) => [
        `torch-${x}`,
        { asset: 'torch', layer: 'objects', pose: { x, y: 0 }, rotation: 0 },
      ]),
    ),
  }) as SceneDoc;

/** Who is signed in, and what the API has saved. */
let account: string;
let head: { rev: number; torches: number };

const refuse = (): never => {
  throw new DOMException('No storage', 'QuotaExceededError');
};
/** The browser takes nothing more, and still has what it took before. */
const full = (): void => void vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);

/** The editor in a new page: its modules start again, and the browser's storage is still there. */
async function openPage(game = 'game', scene = 'hall') {
  vi.resetModules();
  const page = await import('./scene-work');
  const drawing = () => page.sceneWork(game, scene).drawing!;
  const read = () => page.readScene(game, scene);
  await read();
  return {
    drawing,
    read,
    save: () => page.saveScene(game, scene),
    torches: () => Object.keys(drawing().history.present.objects).length,
    saved: () => page.isDrawingSaved({ drawing: drawing() }),
    draw: (torches: number) =>
      page.setSceneDrawing(game, scene, { ...drawing(), history: record(drawing().history, doc(torches)) }),
    undo: () => page.setSceneDrawing(game, scene, { ...drawing(), history: undo(drawing().history) }),
  };
}

beforeEach(() => {
  account = 'kim';
  head = { rev: 1, torches: 1 };
  /* The API client names the account of every answer before it hands the answer over. */
  api.getEditorScene.mockImplementation(() => {
    window.dispatchEvent(new CustomEvent('ogm:access-state', { detail: { userId: account } }));
    return Promise.resolve({ rev: head.rev, doc: doc(head.torches), author: null, sprites: {} });
  });
  api.saveEditorScene.mockImplementation((_game: string, _scene: string, body: { doc: SceneDoc }) =>
    Promise.resolve({ rev: head.rev + 1, doc: body.doc, saved: true }),
  );
});
afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
  localStorage.clear();
});

it('opens the unsaved steps in the next page, on the revision they started from', async () => {
  const first = await openPage();
  first.draw(2);
  first.draw(3);
  head = { rev: 5, torches: 9 }; // Another device or the chat saved the scene meanwhile.

  const next = await openPage();
  expect([next.torches(), next.saved()]).toEqual([3, false]);
  expect(next.drawing()).toMatchObject({ rev: 1, head: { rev: 5 } });
  /* The API puts the steps since that revision on the newest one, and keeps what others changed beside them. */
  expect(await next.save()).toBe(true);
  expect(api.saveEditorScene.mock.calls).toEqual([['game', 'hall', { baseRev: 1, doc: doc(3), label: 'Map maker' }]]);
});

it.each<['save' | 'undo', () => void]>([
  ['save', () => undefined],
  ['undo', () => undefined],
  ['save', full],
])('ends the draft after %s', async (end, storage) => {
  (await openPage()).draw(3);
  storage();
  const next = await openPage();
  expect(next.torches()).toBe(3);
  await next[end]();
  expect(next.saved()).toBe(true);
  expect(localStorage).toHaveLength(0);

  head = { rev: 7, torches: 4 };
  expect((await openPage()).torches()).toBe(4);
});

it('keeps the work of each account, game and scene apart', async () => {
  const page = await openPage();
  page.draw(3);
  expect((await openPage('other')).torches()).toBe(1);
  expect((await openPage('game', 'crypt')).torches()).toBe(1);

  account = 'lee'; // Signs in where Kim signed out, in the same page and in the next one.
  await page.read();
  expect([page.torches(), page.saved()]).toEqual([1, true]);
  await page.save();
  expect(api.saveEditorScene).not.toHaveBeenCalled();
  const next = await openPage();
  expect(next.torches()).toBe(1);
  next.draw(2);
  await next.save();

  account = 'kim';
  expect((await openPage()).torches()).toBe(3);
});

it('leaves the draft of another tab alone', async () => {
  const [tab, other] = [await openPage(), await openPage()];
  tab.draw(3);
  await other.read();
  expect(other.torches()).toBe(1);
  expect((await openPage()).torches()).toBe(3);
});

it.each([
  ['full', full],
  ['blocked', (): void => void vi.spyOn(window, 'localStorage', 'get').mockImplementation(refuse)],
])('paints and saves with a %s storage', async (_, storage) => {
  storage();
  const page = await openPage();
  page.draw(2);
  expect([page.torches(), page.saved()]).toEqual([2, false]);
  expect(await page.save()).toBe(true);
  expect(page.saved()).toBe(true);
});

it.each(['{', '{}', JSON.stringify({ rev: 1, saved: doc(1, 0), present: doc(3, 0) })])(
  'opens the saved scene when its draft cannot be used: %s',
  async (draft) => {
    localStorage.setItem('ogm.scene-draft.kim/game/hall', draft);
    const page = await openPage();
    expect([page.torches(), page.saved()]).toEqual([1, true]);
  },
);
