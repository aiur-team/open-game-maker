import { gameToHostSchema, type Envelope } from '@ogm/contracts/bridge';
import type { SceneDoc } from '@ogm/contracts/browser';
import { expect, it, vi } from 'vitest';

import type { ReadyPayload, Role } from './bridge.js';
import { harness, ready } from './bridge.fixture.js';
import { blocksPrivateGameMessage, blocksPrivateHostMessage, parseInbound } from './bridge-inbound.js';
import { editorTools, supportsOf } from './editor-tools.js';

const build = (payload: Partial<ReadyPayload>, manifest: Record<string, unknown> = {}) => {
  const message = ready() as Envelope<'ready', ReadyPayload>;
  message.payload = { ...message.payload, ...payload, manifest: { ...message.payload.manifest, ...manifest } };
  return message;
};

async function open(payload: Partial<ReadyPayload>, role: Role = 'owner') {
  const test = harness(() => role);
  const changed = vi.fn();
  const failed = vi.fn();
  test.bridge.onError(failed);
  const tools = editorTools(test.bridge, changed);
  test.inbound(build(payload));
  await test.bridge.whenReady;
  return { ...test, tools, changed, failed };
}

/* The builds people play today say it this way. Without it their editors would lose their tools at the next deploy. */
it('works out what an older build can do from its flags', () => {
  const older = build(
    { screenTracking: true, sceneLoading: true },
    { capabilities: ['live-edit'], editorCategories: [{ canvas: 'arena', subcategories: [] }] },
  );
  expect([...supportsOf(older.payload)].sort()).toEqual(['action', 'arena', 'live', 'pick', 'scene', 'track']);
  /* A game that only tests cards has no canvas for its arena, and its Test button must stay. */
  const cards = { kind: 'test', id: 'foes', label: 'Foes', items: [{ id: 'slime', label: 'Slime' }] };
  expect(supportsOf(build({}, { editorCategories: [{ subcategories: [cards] }] }).payload)).toContain('arena');
  expect(supportsOf(build({}, { editorCategories: [{ subcategories: [] }] }).payload)).not.toContain('arena');
  expect(supportsOf(build({ screenTracking: true, editor: ['time'] }).payload)).toEqual(new Set(['time']));
});

it('asks only what the build names', async () => {
  const { tools, sent, changed } = await open({ screenTracking: true });
  expect([tools.setTest({}), tools.setTime(0.5), tools.mark(), tools.startAt('mark'), tools.lines()]).toEqual([
    false,
    false,
    undefined,
    undefined,
    undefined,
  ]);
  expect(sent).toEqual([]);
  expect(changed).not.toHaveBeenCalled();
});

it('sends the tools a build names', async () => {
  const { tools, sent, changed } = await open({ editor: ['test', 'time', 'from'] });
  expect(tools.setTest({ 'test.safe': true })).toBe(true);
  expect(tools.setTime(0, 2)).toBe(true);
  expect(sent).toEqual([
    expect.objectContaining({ t: 'editor.test', payload: { values: { 'test.safe': true } } }),
    expect.objectContaining({ t: 'editor.time', payload: { rate: 0, step: 2 } }),
  ]);
  expect(() => tools.setTime(1, 2)).toThrow('invalid editor.time');
  expect(changed).toHaveBeenCalled();
});

it.each(['player', 'watcher'] as const)('keeps a %s from cheating in a shared game', async (role) => {
  const { tools, sent, failed } = await open({ editor: ['test', 'time', 'mark', 'lines'] }, role);
  expect(tools.setTest({ 'test.safe': true })).toBe(false);
  expect(tools.setTime(0)).toBe(false);
  await expect(tools.mark()).rejects.toThrow('forbidden');
  await expect(tools.lines()).rejects.toThrow('forbidden');
  expect(sent).toEqual([]);
  expect(failed).toHaveBeenCalledWith(expect.objectContaining({ code: 'forbidden' }));
});

it('plays a build whose editor it cannot read and keeps what was wrong with it', () => {
  const read = (manifest: object) =>
    (parseInbound(build({}, manifest as Record<string, unknown>)) as Envelope<'ready', ReadyPayload>).payload.manifest;
  const broken = read({ editor: { play: 7 } });
  expect(broken.editor).toBeUndefined();
  expect(broken.editorProblem).toMatch(/^editor\.play: /u);
  expect(read({ editor: { waves: true }, editorProblem: 'from the game' })).not.toHaveProperty('editorProblem');
});

const drawn: SceneDoc = {
  ...{ schemaVersion: 1, game: 'game', scene: 'hall', packAdapter: 'models-3d' },
  ...{ layers: {}, objects: {}, hd2d: {} },
};

it('has the game look at a drawing, and knows nothing where it could not', async () => {
  const older = await open({ editor: ['scene'], sceneLoading: true });
  expect(older.tools.checkScene(drawn, {})).toBeUndefined();

  const { tools, bridge } = await open({ editor: ['scene', 'scene.check'] });
  const ask = vi.spyOn(bridge, 'ask');
  ask.mockResolvedValueOnce({ ok: true, refused: 'no doorway', at: [{ x: 1, y: 2 }] } as never);
  await expect(tools.checkScene(drawn, { type: 'room' })).resolves.toMatchObject({ refused: 'no doorway' });
  const question = { doc: drawn, fields: { type: 'room' } };
  expect(ask).toHaveBeenCalledWith('editor.scene.check', question, 'editor.scene.checked', 3_000);
  ask.mockResolvedValueOnce({ ok: false } as never);
  await expect(tools.checkScene(drawn, {})).resolves.toBeUndefined();
});

it('takes no answer with more cells than a map can mark', () => {
  const cells = (many: number) => Array.from({ length: many }, (_, x) => ({ x, y: 0 }));
  const takes = (payload: object) =>
    gameToHostSchema.safeParse({ v: 1, id: 'g-1', t: 'editor.scene.checked', replyTo: 'h-1', payload }).success;
  expect(takes({ ok: true, at: cells(64), openings: cells(16) })).toBe(true);
  expect(takes({ ok: true, at: cells(65) })).toBe(false);
  expect(takes({ ok: true, openings: cells(17) })).toBe(false);
  expect(takes({ ok: true, at: [{ x: 0.5, y: 0 }] })).toBe(false);
});

/* A floor with a plan, and an order of levels without one: both are a draw. */
it('takes one draw from a pool, with a plan or without, and no plan it could not show', () => {
  const takes = (roll: object) =>
    gameToHostSchema.safeParse({ v: 1, id: 'g-1', t: 'editor.pooled', replyTo: 'h-1', payload: { roll } }).success;
  const floor = { label: 'Floor 3', rows: ['S..#', '#..E'], scenes: [{ id: 'hall', cells: [{ x: 1, y: 0 }] }] };
  expect(takes(floor)).toBe(true);
  expect(takes({ label: 'Order of levels', scenes: [{ id: 'bridge' }, { id: 'hall' }], gaps: ['One short'] })).toBe(
    true,
  );
  expect(takes({ ...floor, rows: ['S.x'] })).toBe(false);
  expect(takes({ ...floor, rows: Array(65).fill('.') })).toBe(false);
});

it('takes a way through a scene of at most 2,000 points', () => {
  const takes = (many: number) =>
    gameToHostSchema.safeParse({
      ...{ v: 1, id: 'g-1', t: 'editor.trailed', replyTo: 'h-1' },
      payload: { trail: { scene: 'hall', points: Array.from({ length: many }, (_, at) => [at / 10, 0.5]) } },
    }).success;
  expect(takes(2_000)).toBe(true);
  expect(takes(2_001)).toBe(false);
});

/* #4444: a message waits for it, so a game that does not answer costs 0.7 s and no more. */
it('asks a build that names it for a picture, for 700 ms, and only for somebody who can edit', async () => {
  const older = await open({ editor: ['lines'] });
  expect(older.tools.picture()).toBeUndefined();

  const { tools, bridge, sent } = await open({ editor: ['picture'] });
  const ask = vi.spyOn(bridge, 'ask');
  ask.mockResolvedValueOnce({ image: 'data:image/webp;base64,UklGRg==' } as never);
  await expect(tools.picture()).resolves.toBe('data:image/webp;base64,UklGRg==');
  expect(ask).toHaveBeenCalledWith('editor.picture', {}, 'editor.pictured', 700);
  ask.mockResolvedValueOnce({} as never);
  await expect(tools.picture()).resolves.toBeUndefined();
  expect(sent).toEqual([]);

  const player = await open({ editor: ['picture'] }, 'player');
  await expect(player.tools.picture()).rejects.toThrow('forbidden');
  expect(player.sent).toEqual([]);
});

it("lets no picture of a player's own game files through", () => {
  expect(blocksPrivateHostMessage('editor.picture', { v: 1, id: 'h-1', t: 'editor.picture', payload: {} })).toBe(true);
  expect(blocksPrivateGameMessage('editor.pictured')).toBe(true);
});
