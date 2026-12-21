import { expect, it } from 'vitest';

import { gameToHostSchema } from '../src/bridge.js';
import { gameManifestSchema } from '../src/game.js';
import { emittedValidator } from './json-schema.js';
import { loadJson } from './helpers.js';

it('uses the same HTTP(S) restriction in the runtime and emitted bridge schemas', () => {
  const validate = emittedValidator('bridge.v1');
  for (const [url, valid] of [
    ['https://example.org/help', true],
    ['HTTP://example.org/help', true],
    ['http://', false],
    ['javascript:alert(1)', false],
    ['file:///etc/example', false],
  ] as const) {
    const message = { v: 1, id: 'external-1', t: 'host.external.openURL', payload: { url } };
    expect(gameToHostSchema.safeParse(message).success, url).toBe(valid);
    expect(validate(message), url).toBe(valid);
  }
});

it('rejects touch contacts without a pointer set in runtime and published schemas', () => {
  const fixture = loadJson('fixtures/game.v1.json') as Record<string, unknown>;
  const invalid = {
    ...fixture,
    inputs: { actions: {}, controls: { gameplay: { layout: 'tap', touchEvents: true, buttons: [] } } },
  };
  const ready = { v: 1, id: 'ready-1', t: 'ready', payload: { protocol: 1, manifest: invalid, marks: [] } };
  expect(gameManifestSchema.safeParse(invalid).success).toBe(false);
  expect(gameToHostSchema.safeParse(ready).success).toBe(false);
  expect(emittedValidator('game.v1')(invalid)).toBe(false);
  expect(emittedValidator('bridge.v1')(ready)).toBe(false);
});

it('requires pointer kind in a touch-enabled published control set', () => {
  const fixture = loadJson('fixtures/game.v1.json') as Record<string, unknown>;
  const pointer = { position: 'cursor', primary: 'click', secondary: 'context', drag: 'drag', zoom: 'zoom' };
  const invalid = {
    ...fixture,
    inputs: {
      actions: { cursor: 'stick', click: 'button', context: 'button', drag: 'button', zoom: 'axis' },
      controls: { gameplay: { layout: 'tap', touchEvents: true, pointer, buttons: [] } },
    },
  };
  expect(gameManifestSchema.safeParse(invalid).success).toBe(false);
  expect(emittedValidator('game.v1')(invalid)).toBe(false);
});

it('preserves transport save ordering metadata through bridge validation', () => {
  const order = { stream: 'session-a', sequence: 7 };
  const save = { saveSchemaVersion: 1, data: new Uint8Array([1]), _ogmOrder: order };
  const write = gameToHostSchema.parse({ v: 1, id: 'write', t: 'save.write', payload: save });
  const capture = gameToHostSchema.parse({
    v: 1,
    id: 'capture',
    t: 'save.captured',
    replyTo: 'request',
    payload: { save },
  });
  expect(write.t === 'save.write' && write.payload._ogmOrder).toEqual(order);
  expect(capture.t === 'save.captured' && capture.payload.save._ogmOrder).toEqual(order);
});
