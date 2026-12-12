import { readFileSync } from 'node:fs';

import { gameToHostSchema } from '@ogm/contracts/bridge';
import { describe, expect, it } from 'vitest';

import { nativeIncomingKinds, validateNativeHello, validateNativeMessage } from '../../js/host/validate.js';

const ready = JSON.parse(
  readFileSync(new URL('../../../contracts/fixtures/bridge-ready.v1.json', import.meta.url), 'utf8'),
);
const envelope = (t: string, payload: unknown, replyTo?: string) => ({
  v: 1,
  id: 'message-1',
  t,
  payload,
  ...(replyTo ? { replyTo } : {}),
});

describe('Mini wire validation', () => {
  it('accepts the contract fixture and enforces the handshake version and envelope', () => {
    expect(validateNativeMessage(ready)).toEqual(gameToHostSchema.parse(ready));
    expect(validateNativeHello(envelope('hello', { protocol: 1 }))).toBe(true);
    expect(validateNativeHello(envelope('hello', { protocol: 9 }))).toBe(false);
    expect(validateNativeHello({ ...envelope('hello', { protocol: 1 }), surprising: true })).toBe(false);
  });

  it('agrees on native message shapes and rejects malformed snapshots or controls before routing', () => {
    const fixtures = [
      envelope('lifecycle.suspend.ack', {}, 'suspend-1'),
      envelope('lifecycle.suspend.ack', {}),
      envelope('save.write', { saveSchemaVersion: 1, data: { level: 8 }, reason: 'hidden' }),
      envelope('save.write', { saveSchemaVersion: -1, data: {} }),
      envelope('host.controls', { layout: 'gameplay', badges: { go: 1 } }),
      envelope('host.controls', { layout: 'Bad Layout' }),
      envelope('host.back', { enabled: true }),
      envelope('host.back', { enabled: 'sure' }),
      envelope('score.submit', { board: 'high', value: 100, requestId: 'score-1' }),
      envelope('score.submit', { board: 'high', value: -1, requestId: 'score-2' }),
      envelope('score.query', { board: 'high', kind: 'top', limit: 51, requestId: 'score-3' }),
      envelope('net.room.join', { requestId: 'offline', invite: 'fake-room' }),
      envelope('net.room.join', { requestId: 'offline', invite: '' }),
    ];
    for (const fixture of fixtures)
      expect(Boolean(validateNativeMessage(fixture)), fixture.t).toBe(gameToHostSchema.safeParse(fixture).success);
    expect(nativeIncomingKinds.filter((name) => name.startsWith('net.'))).toEqual(['net.room.join']);
    expect(nativeIncomingKinds).not.toContain('host.textEntry.open');
  });
});
