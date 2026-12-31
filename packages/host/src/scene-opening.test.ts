import { gameToHostSchema } from '@ogm/contracts/bridge';
import { SceneDocSchema, type SceneOpening } from '@ogm/contracts/browser';
import { BridgeError } from '@ogm/iframe-bridge';
import { expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { ReadyPayload } from './bridge.js';
import { harness, ready } from './bridge.fixture.js';
import { openScene, SceneRefusedError } from './scene-opening.js';

const doc = {
  ...{ schemaVersion: 1 as const, game: 'host-test', scene: 'crypt-hall', packAdapter: 'models-3d' },
  ...{ layers: {}, objects: {}, hd2d: {} },
};
const head = { rev: 4, doc };
const fields = { type: 'room', theme: 'crypt', floors: [2, 3], chance: 35 };

/** A build answering with `payload`, that said this about its scene hooks when it started. */
function build(support: Partial<ReadyPayload>, payload: unknown = { ok: true }) {
  const request = vi.fn<(opening: SceneOpening) => Promise<unknown>>();
  request.mockResolvedValue({ v: 1, id: 'reply', t: 'editor.scene.loaded', payload });
  const readyPayload = { ...(ready().payload as ReadyPayload), ...support };
  return {
    request,
    open: (opening: SceneOpening) => openScene(opening, { ready: readyPayload, role: 'owner', request }),
  };
}

it('sends a build from before scene fields nothing its strict copy of the message would drop', async () => {
  const olderOpening = z.strictObject({ rev: z.number(), doc: SceneDocSchema });
  const { request, open } = build({ sceneLoading: true });
  await expect(open({ ...head, fields })).resolves.toBeUndefined();
  expect(olderOpening.parse(request.mock.calls[0]![0])).toEqual(head);
  await expect(open({ ...head, fields, try: true })).rejects.toThrow('cannot load');
  expect(request).toHaveBeenCalledOnce();
});

it('hands a build that reads them the fields, and asks it to try the scene', async () => {
  const { request, open } = build({ sceneLoading: true, sceneFields: true, sceneTry: true });
  await open({ ...head, fields });
  await open({ ...head, fields, try: true });
  await open(head);
  expect(request.mock.calls.map(([opening]) => opening)).toEqual([
    { ...head, fields },
    { ...head, fields, try: true },
    head,
  ]);
});

it("tells the game's own refusal from a failure to ask it", async () => {
  const support = { sceneLoading: true };
  await expect(build(support, { ok: true, refused: 'door not connected' }).open(head)).resolves.toBe(
    'door not connected',
  );
  const refused = build(support, { ok: false, reason: 'Error: not one of this game’s scenes' }).open(head);
  await expect(refused).rejects.toEqual(new SceneRefusedError('not one of this game’s scenes'));
  await expect(refused).rejects.toBeInstanceOf(SceneRefusedError);
  for (const failed of [
    build(support, { ok: false, reason: 'Scene loading is unavailable' }).open(head),
    build(support, 'nonsense').open(head),
    openScene(head, { ready: undefined, role: 'owner', request: vi.fn() }),
    openScene(head, {
      ready: ready().payload as ReadyPayload,
      role: 'owner',
      request: () => Promise.reject(new BridgeError('timeout')),
    }),
  ])
    await expect(failed).rejects.not.toBeInstanceOf(SceneRefusedError);
});

it('opens a scene with its fields through the running bridge', async () => {
  const { bridge, inbound, requests } = harness(() => 'editor');
  const message = ready();
  const payload = { ...(message.payload as object), sceneLoading: true, sceneFields: true };
  expect(gameToHostSchema.safeParse({ ...message, payload }).success).toBe(true);
  inbound({ ...message, payload });
  await bridge.loadScene({ ...head, fields });
  expect(requests).toEqual([expect.objectContaining({ t: 'editor.scene.load', payload: { ...head, fields } })]);
  bridge.close();
});

/* The scene schemas are strict in every build: one that doesn't know `from` would drop the whole request. */
it('names the cell to start from only to a build that asked for it', async () => {
  const from = { x: 3, y: 4 };
  const older = build({ sceneLoading: true, sceneTry: true });
  await older.open({ ...head, try: true, from });
  expect(older.request.mock.calls[0]![0]).toEqual({ ...head, try: true });
  const newer = build({ sceneLoading: true, sceneTry: true, editor: ['scene', 'scene.try', 'scene.from'] });
  await newer.open({ ...head, try: true, from });
  expect(newer.request.mock.calls[0]![0]).toEqual({ ...head, try: true, from });
});
