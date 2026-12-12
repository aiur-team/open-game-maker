import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { replayFingerprint } from '../../host/src/replay.js';

const fingerprintSource = readFileSync(new URL('../js/fingerprint.js', import.meta.url), 'utf8');
const corpusSource = readFileSync(new URL('./fixtures/fingerprint-corpus.js', import.meta.url), 'utf8');
const context = {} as { __ogmFingerprint: (state: unknown) => string; fingerprintCorpus: [string, unknown][] };
runInNewContext(fingerprintSource, context, { filename: 'fingerprint.js' });
runInNewContext(corpusSource, context, { filename: 'fingerprint-corpus.js' });

const goldenSchema = z.object({ state: z.unknown(), fingerprint: z.string().regex(/^[0-9a-f]{64}$/u) });
const expectedDir = new URL('./expected/', import.meta.url);
const goldens = readdirSync(expectedDir).filter((name) => name.endsWith('.json'));

describe('handheld replay fingerprints', () => {
  it.each(context.fingerprintCorpus)('matches the host for %s', (_label, state) => {
    expect(context.__ogmFingerprint(state)).toBe(replayFingerprint(state));
  });

  it.each(goldens)('matches the frozen fingerprint for %s', (name) => {
    const { state, fingerprint } = goldenSchema.parse(JSON.parse(readFileSync(new URL(name, expectedDir), 'utf8')));
    expect(context.__ogmFingerprint(state)).toBe(fingerprint);
    expect(replayFingerprint(state)).toBe(fingerprint);
  });

  it('reports the same snapshot it fingerprints when state contains undefined', () => {
    let reads = 0;
    const state = {
      get value() {
        return ++reads;
      },
      missing: undefined,
      items: [undefined],
    };
    const realm = { __ogmState: () => state };
    runInNewContext(fingerprintSource, realm, { filename: 'fingerprint.js' });
    const output = runInNewContext('__ogmStateJson(1, false)', realm) as string;

    expect(JSON.parse(output)).toEqual({
      tick: 1,
      state: { items: [null], value: 1 },
      fingerprint: replayFingerprint({ items: [undefined], missing: undefined, value: 1 }),
    });
    expect(reads).toBe(1);
  });

  it('preserves captured fields without calling their custom JSON serializer', () => {
    let calls = 0;
    const state = {
      nested: {
        score: 1,
        toJSON() {
          calls++;
          return { score: 2 };
        },
      },
    };
    const realm = { __ogmState: () => state };
    runInNewContext(fingerprintSource, realm, { filename: 'fingerprint.js' });
    const output = runInNewContext('__ogmStateJson(1, false)', realm) as string;

    expect(JSON.parse(output)).toEqual({
      tick: 1,
      state: { nested: { score: 1 } },
      fingerprint: replayFingerprint(state),
    });
    expect(calls).toBe(0);
  });

  it('keeps sparse array positions in the report and uses the host fingerprint', () => {
    const state = { items: new Array<unknown>(1) };
    const realm = { __ogmState: () => state };
    runInNewContext(fingerprintSource, realm, { filename: 'fingerprint.js' });
    const output = runInNewContext('__ogmStateJson(1, false)', realm) as string;

    expect(JSON.parse(output)).toEqual({
      tick: 1,
      state: { items: [null] },
      fingerprint: replayFingerprint(state),
    });
  });
});
