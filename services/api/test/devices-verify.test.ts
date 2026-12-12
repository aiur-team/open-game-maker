import { b64uEncode, canonicalize, chainHash, nobleSigner, signRecord } from '@gm/device-sync/device';
import type { ScoreRecord } from '@ogm/contracts/scores';
import { expect, it } from 'vitest';

import { scoreBurstIndexes, scoreIntegrity, verifySignature } from '../src/devices/verify.js';

const signer = nobleSigner(new Uint8Array(32).fill(7));
const publicKey = b64uEncode(signer.publicKey);
const device = 'dev_01JF0000000000000000000000';
const now = new Date('2026-12-12T12:00:00.000Z');

function signedScore(changes: Partial<ScoreRecord> = {}): ScoreRecord {
  return signRecord(
    {
      v: 1 as const,
      type: 'score' as const,
      id: `${device}:1`,
      device,
      seq: 1,
      game: 'g-fixture',
      build: 'bld-fixture',
      profile: 'prf_01JF0000000000000000000000',
      player: 'Mia',
      board: 'high',
      value: 100,
      at: now.toISOString(),
      clock: 'trusted' as const,
      prev: '',
      run: { mode: 'solo', checkpoint: 2 },
      ...changes,
    },
    signer,
  );
}

const context = { publicKey, predecessor: null, hasEarlier: false, boardKnown: true, burst: false, now };

it('verifies the shared canonical signed envelope and reports edited or unlinked scores', () => {
  const record = signedScore();
  expect(verifySignature(record, publicKey)).toBe(true);
  expect(verifySignature(record, 'invalid')).toBe(false);
  expect(scoreIntegrity(record, context)).toEqual({ signature: 'valid', flags: [] });
  expect(scoreIntegrity({ ...record, value: 101 }, context)).toEqual({
    signature: 'invalid',
    flags: ['bad_signature'],
  });
  expect(scoreIntegrity({ ...record, sig: undefined }, context)).toEqual({ signature: 'none', flags: ['unsigned'] });
  expect(scoreIntegrity(record, { ...context, publicKey: null })).toEqual({
    signature: 'none',
    flags: ['unsigned_device'],
  });
});

it('uses the canonical predecessor including the signature and permits an unknown prefix', () => {
  const first = signedScore();
  const second = signedScore({ seq: 2, id: `${device}:2`, prev: chainHash(first) });
  const chained = { ...context, predecessor: canonicalize(first), hasEarlier: true };
  expect(scoreIntegrity(second, chained).flags).toEqual([]);
  expect(scoreIntegrity(signedScore({ prev: '' }), chained).flags).toEqual(['chain_gap']);
  expect(scoreIntegrity(second, context).flags).toEqual([]);
  expect(scoreIntegrity(first, { ...context, hasEarlier: true }).flags).toEqual(['chain_gap']);
});

it('flags future trusted clocks and unknown boards, preserving other outcomes', () => {
  const later = new Date(now.getTime() + 86_400_001).toISOString();
  expect(scoreIntegrity(signedScore({ at: later }), { ...context, boardKnown: false }).flags).toEqual([
    'clock_future',
    'unknown_board',
  ]);
  expect(scoreIntegrity(signedScore({ at: later, clock: 'untrusted' }), context).flags).toEqual([]);
});

it('flags only scores beyond 120 in one rolling minute', () => {
  const original = signedScore();
  const observations = Array.from({ length: 131 }, (_, index) => ({
    ...original,
    at: new Date(now.getTime() + (index === 130 ? 110_000 : index * 380)).toISOString(),
  }));
  expect([...scoreBurstIndexes(observations)]).toEqual(Array.from({ length: 10 }, (_, index) => 120 + index));
  expect(scoreIntegrity(original, { ...context, burst: true }).flags).toEqual(['burst']);
});
