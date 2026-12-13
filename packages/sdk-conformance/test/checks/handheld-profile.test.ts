import type { GameManifest } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { c13Offline } from '../../src/checks/c13-offline.js';
import { c14Suspend } from '../../src/checks/c14-suspend.js';
import { fakeContext } from '../fake-session.js';

const portable = {
  standard: 1,
  targets: ['mini'],
  requires: ['canvas2d-subset'],
  render: { default: { api: 'canvas2d-subset', fit: 'integer' } },
} satisfies NonNullable<GameManifest['portable']>;

describe('handheld conformance', () => {
  it('boots and advances while withholding multiplayer and rooms', async () => {
    const context = fakeContext({ manifest: { portable, capabilities: ['audio', 'multiplayer', 'rooms'] } });
    expect(await c13Offline.run(context)).toMatchObject({ status: 'pass' });
    expect(context.sessions[0]?.options.capabilities).toEqual(['audio']);
    expect(context.sessions[0]?.closed).toBe(true);
  });

  it('fails when the game cannot boot without the multiplayer capability', async () => {
    const context = fakeContext({ manifest: { portable }, requires: 'multiplayer' });
    expect(await c13Offline.run(context)).toMatchObject({
      status: 'fail',
      detail: expect.stringContaining('without multiplayer'),
    });
  });

  it('requires a new save and its acknowledgement inside the deadline', async () => {
    expect(await c14Suspend.run(fakeContext({ manifest: { portable }, suspendElapsedMs: 200 }))).toMatchObject({
      status: 'pass',
      detail: 'save v1 flushed and acknowledged in 200 ms',
    });
    for (const [script, detail] of [
      [{ suspendWithoutSave: true, bootSave: true }, 'before a new save.write'],
      [{ suspendWithoutAck: true }, 'did not acknowledge'],
      [{ suspendElapsedMs: 251 }, 'limit 250 ms'],
    ] as const) {
      expect(await c14Suspend.run(fakeContext({ manifest: { portable }, ...script }))).toMatchObject({
        status: 'fail',
        detail: expect.stringContaining(detail),
      });
    }
  });

  it('leaves web-only games and handheld games without saves out of the added checks', async () => {
    expect(await c13Offline.run(fakeContext())).toMatchObject({ status: 'unchecked' });
    expect(await c14Suspend.run(fakeContext())).toMatchObject({ status: 'unchecked' });
    expect(await c14Suspend.run(fakeContext({ manifest: { portable, saves: false } }))).toMatchObject({
      status: 'unchecked',
    });
  });
});
