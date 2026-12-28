import type { Envelope } from '@ogm/contracts/bridge';
import { expect, it, vi } from 'vitest';

import type { ReadyPayload, Role } from './bridge.js';
import { harness, ready } from './bridge.fixture.js';
import { parseInbound } from './bridge-inbound.js';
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
