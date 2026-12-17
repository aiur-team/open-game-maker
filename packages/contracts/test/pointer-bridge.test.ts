import { expect, it } from 'vitest';

import { gameToHostSchema } from '../src/bridge.js';
import { loadJson } from './helpers.js';
import { emittedValidator } from './json-schema.js';

it('accepts a newer control kind in both the host handshake and its published JSON schema', () => {
  const ready = loadJson<{ payload: { manifest: { inputs: Record<string, unknown> } } }>(
    'fixtures/bridge-ready.v1.json',
  );
  ready.payload.manifest.inputs.controls = { gameplay: { layout: 'tap', kind: 'future-control', buttons: [] } };
  expect(gameToHostSchema.safeParse(ready).success).toBe(true);
  expect(emittedValidator('bridge.v1')(ready)).toBe(true);
});
