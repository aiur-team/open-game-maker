import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import {
  DeviceSyncRequestSchema,
  DeviceSyncResponseSchema,
  parseDeviceRecord,
  ScoreRecordSchema,
  scoresSchemas,
} from './scores.js';

function fixture(path: string): unknown {
  return JSON.parse(readFileSync(new URL(`../fixtures/${path}.json`, import.meta.url), 'utf8'));
}

describe('score and sync fixtures', () => {
  // The signed fixtures use RFC 8032 test vector 1. The chained score hashes the signed basic score.
  it.each([
    ['score-record/basic', 'scores.score-record.v1'],
    ['score-record/chained', 'scores.score-record.v1'],
    ['save-record', 'scores.save-record.v1'],
    ['sync-header', 'scores.sync-header.v1'],
    ['device-sync.request', 'scores.device-sync.request.v1'],
    ['device-sync.response', 'scores.device-sync.response.v1'],
    ['list', 'scores.list.v1'],
    ['web-submit', 'scores.web-submit.v1'],
  ] as const)('round-trips %s', (path, schemaId) => {
    const record = fixture(`scores/${path}`);
    expect(scoresSchemas[schemaId].parse(record)).toEqual(record);
  });

  it.each(['score-record/basic', 'score-record/chained', 'save-record', 'sync-header'])(
    'parses %s as a supported device record',
    (path) => {
      const record = fixture(`scores/${path}`);
      expect(parseDeviceRecord(record)).toEqual({ status: 'ok', record });
    },
  );

  it('passes unknown and malformed records through a valid batch for individual handling', () => {
    const batch = DeviceSyncRequestSchema.parse(fixture('scores/device-sync.request'));
    expect(batch.records.map((record) => parseDeviceRecord(record).status)).toEqual([
      'ok',
      'invalid',
      'ok',
      'ok',
      'unsupported',
    ]);
    const { results } = DeviceSyncResponseSchema.parse(fixture('scores/device-sync.response'));
    expect(results).toHaveLength(batch.records.length);
    expect(results[1]).toEqual({ status: 'rejected', reason: 'invalid' });
    expect(results[4]).toEqual({ status: 'unsupported' });
    expect(DeviceSyncResponseSchema.safeParse({ results: [{ status: 'accepted' }], syncedThrough: 1044 }).success).toBe(
      false,
    );
  });
});

describe('device record parsing', () => {
  it('reports v2 as unsupported without applying v1 payload validation', () => {
    expect(parseDeviceRecord(fixture('scores-negative/v2-record'))).toEqual({
      status: 'unsupported',
      v: 2,
    });
    expect(parseDeviceRecord({ v: 2, type: 'future-type', id: 'future:7' })).toEqual({
      status: 'unsupported',
      v: 2,
      id: 'future:7',
    });
  });

  it('rejects inputs without a device record envelope', () => {
    expect(parseDeviceRecord(fixture('scores-negative/not-a-record'))).toMatchObject({ status: 'invalid' });
    expect(parseDeviceRecord({ v: 2 })).toMatchObject({ status: 'invalid' });
    expect(parseDeviceRecord({ v: 1, type: 'future-type' })).toMatchObject({ status: 'invalid' });
  });

  it.each([
    ['wrong-id', 'id'],
    ['float-value', 'value'],
  ])('reports the field on %s', (path, field) => {
    expect(parseDeviceRecord(fixture(`scores-negative/${path}`))).toMatchObject({
      status: 'invalid',
      issues: expect.arrayContaining([expect.objectContaining({ path: [field] })]),
    });
  });

  it('keeps negative integer values for later device score verification', () => {
    const score = ScoreRecordSchema.parse(fixture('scores/score-record/basic'));
    const record = { ...score, value: -1 };
    expect(parseDeviceRecord(record)).toEqual({ status: 'ok', record });
  });

  it.each(['score-record/basic', 'save-record'])('reads %s from a build without a release', (path) => {
    const record = fixture(`scores/${path}`) as Record<string, unknown>;
    delete record.release;
    delete record.sig;
    expect(parseDeviceRecord(record)).toEqual({ status: 'ok', record });
  });

  it.each(['score-record/basic', 'save-record', 'sync-header'])('rejects noncanonical signature text on %s', (path) => {
    const record = fixture(`scores/${path}`) as Record<string, unknown>;
    expect(parseDeviceRecord({ ...record, sig: `${'A'.repeat(85)}B` })).toMatchObject({
      status: 'invalid',
      issues: expect.arrayContaining([expect.objectContaining({ path: ['sig'] })]),
    });
  });

  it('preserves game save JSON for signature verification', () => {
    const save = fixture('scores/save-record') as Record<string, unknown>;
    const data = JSON.parse('{"__proto__":{"level":2},"position":[3,4.5],"🎮":"🎉"}') as Record<string, unknown>;
    const position = { x: 2, y: 4.5 };
    data.active = position;
    data.checkpoints = [position];
    const record = { ...save, data };
    const result = parseDeviceRecord(record);
    expect(result).toMatchObject({ status: 'ok' });
    expect(result.status === 'ok' && result.record.type === 'save' && JSON.stringify(result.record.data)).toBe(
      JSON.stringify(data),
    );
  });

  const cyclicData: { next?: unknown } = {};
  cyclicData.next = cyclicData;
  it.each([
    ['an undefined payload', undefined],
    ['a nested undefined value', { inventory: [undefined] }],
    ['a bigint', { coins: 2n }],
    ['a Map', { inventory: new Map([['coins', 2]]) }],
    ['a sparse array', Array<unknown>(1)],
    ['a cycle', cyclicData],
  ])('rejects %s instead of accepting a save that cannot round-trip through JSON', (_label, data) => {
    const save = fixture('scores/save-record') as Record<string, unknown>;
    expect(parseDeviceRecord({ ...save, data })).toMatchObject({
      status: 'invalid',
      issues: expect.arrayContaining([expect.objectContaining({ path: ['data'] })]),
    });
  });

  it('rejects save payloads that cannot be canonicalized for signature verification', () => {
    const save = fixture('scores/save-record') as Record<string, unknown>;
    const data: unknown = JSON.parse('{"__proto__":{"inventory":[1e400]}}');
    expect(parseDeviceRecord({ ...save, data })).toMatchObject({
      status: 'invalid',
      issues: expect.arrayContaining([expect.objectContaining({ path: ['data'] })]),
    });
  });

  it.each([
    ['an unpaired high surrogate in a value', '{"inventory":["\\ud800"]}'],
    ['an unpaired low surrogate in a key', '{"inventory":{"\\udfff":1}}'],
  ])('rejects a save payload with %s', (_label, data) => {
    const save = fixture('scores/save-record') as Record<string, unknown>;
    expect(parseDeviceRecord({ ...save, data: JSON.parse(data) })).toMatchObject({
      status: 'invalid',
      issues: expect.arrayContaining([expect.objectContaining({ path: ['data'] })]),
    });
  });

  it.each([
    ['score-record/basic', { player: '\ud800' }, ['player']],
    ['score-record/basic', { run: { ['\ud800']: 1 } }, ['run']],
    ['save-record', { build: '\ud800' }, ['build']],
    [
      'sync-header',
      { profiles: [{ profileId: 'prf_01JF0000000000000000000000', name: '\udfff' }] },
      ['profiles', 0, 'name'],
    ],
  ] as const)('rejects invalid Unicode in %s for %j', (path, fields, issuePath) => {
    const record = fixture(`scores/${path}`) as Record<string, unknown>;
    expect(parseDeviceRecord({ ...record, ...fields })).toMatchObject({
      status: 'invalid',
      issues: expect.arrayContaining([expect.objectContaining({ path: issuePath })]),
    });
  });

  it('rejects malformed Unicode in web score run metadata', () => {
    const score = fixture('scores/web-submit') as Record<string, unknown>;
    const schema = scoresSchemas['scores.web-submit.v1'];
    expect(schema.safeParse({ ...score, run: { mode: '\ud800' } }).success).toBe(false);
    expect(schema.safeParse({ ...score, run: { label: '\udfff' } }).success).toBe(false);
  });

  it('preserves all validated run metadata for signature verification', () => {
    const score = ScoreRecordSchema.parse(fixture('scores/score-record/basic'));
    const run: unknown = JSON.parse('{"durationMs":312000,"__proto__":3}');
    const record = { ...score, run };
    expect(JSON.stringify(ScoreRecordSchema.parse(record))).toBe(JSON.stringify(record));
    expect(parseDeviceRecord({ ...score, run: JSON.parse('{"__proto__":3.5}') })).toMatchObject({ status: 'invalid' });
  });
});
