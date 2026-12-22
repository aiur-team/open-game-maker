import { describe, expect, it } from 'vitest';

import { gameToHostSchema, hostToGameSchema } from '../src/bridge.js';
import { emittedValidator } from './json-schema.js';

const bridgeJson = emittedValidator('bridge.v1');
const accepts = (schema: typeof hostToGameSchema | typeof gameToHostSchema, t: string, payload: unknown) => {
  const message = { v: 1, id: `${t}-1`, t, payload };
  const { success } = schema.safeParse(message);
  expect(bridgeJson(message)).toBe(success);
  return success;
};

describe('placed things on the bridge', () => {
  it('names the things the editor follows, up to a full arena', () => {
    const track = (ids: unknown) => accepts(hostToGameSchema, 'editor.track', { ids });
    const ids = Array.from({ length: 500 }, (_, index) => `goblin-${index}`);
    expect(track(ids)).toBe(true);
    expect(track([])).toBe(true);
    expect(track([...ids, 'one-more'])).toBe(false);
    expect(track([''])).toBe(false);
  });

  it('carries where several things are in one message', () => {
    const screen = (things: unknown) => accepts(gameToHostSchema, 'editor.screen', { things });
    expect(
      screen([
        { id: 'goblin', x: 0.25, y: 1.1 },
        { id: 'chest', offscreen: true },
      ]),
    ).toBe(true);
    expect(screen([{ id: 'goblin', x: 0.25 }])).toBe(false);
  });

  it('answers for a point with a spot, and with the four corners of its cell or none', () => {
    const spot = (payload: object) => accepts(gameToHostSchema, 'editor.projected', payload);
    const corner = { x: 0.25, y: 0.5 };
    expect(spot({ position: null })).toBe(true);
    expect(spot({ position: [2, 0, -1] })).toBe(true);
    expect(spot({ position: [2, 0, -1], outline: [corner, corner, corner, corner] })).toBe(true);
    expect(spot({ position: [2, 0, -1], outline: [corner, corner, corner] })).toBe(false);
    expect(spot({ position: [2, 0, -1], outline: [corner, corner, corner, { x: 0.25 }] })).toBe(false);
  });

  it('names the catalogue asset an arena placement shows', () => {
    const place = (asset?: string) =>
      accepts(hostToGameSchema, 'editor.arena', {
        phase: 'edit',
        layout: [{ id: 'one', enemy: 'set-dressing', position: [1, 0, 2], ...(asset === undefined ? {} : { asset }) }],
      });
    expect(place()).toBe(true);
    expect(place('t1:kenney-graveyard-kit/models/coffin.glb@1.0')).toBe(true);
    expect(place('coffin')).toBe(false);
  });
});
