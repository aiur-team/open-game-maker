import { describe, expect, it } from 'vitest';

import { EDITOR_PICTURE_MAX_CHARS } from '../src/bridge-editor.js';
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

  it('says which picked sounds a build plays, and which it has no file for', () => {
    const playing = (payload: unknown) => accepts(gameToHostSchema, 'editor.playing', payload);
    const cave = { control: 'music.floors', pick: 't1:example-pack/cave@1' };
    expect(playing({ music: null })).toBe(true);
    expect(playing({ music: { ...cave, missing: true, vol: 0.5, loop: [2, 8] }, effects: [cave] })).toBe(true);
    expect(playing({ music: { control: 'music.floors' } })).toBe(false);
    expect(playing({ effects: [cave] })).toBe(false);
    expect(playing({ music: null, effects: Array.from({ length: 33 }, () => cave) })).toBe(false);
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

  it('says how far an arena placement is turned', () => {
    const place = (rotationY: unknown) =>
      accepts(hostToGameSchema, 'editor.arena', {
        phase: 'edit',
        layout: [{ id: 'one', enemy: 'brute', position: [1, 0, 2], rotationY }],
      });
    expect(place(270)).toBe(true);
    expect(place('270')).toBe(false);
  });
});

it('carries a small WebP of the game, or none', () => {
  const pictured = (image?: string) => accepts(gameToHostSchema, 'editor.pictured', { image });
  const start = 'data:image/webp;base64,';
  expect(accepts(hostToGameSchema, 'editor.picture', {})).toBe(true);
  expect(pictured(`${start}UklGRg==`)).toBe(true);
  expect(accepts(gameToHostSchema, 'editor.pictured', {})).toBe(true);
  expect(pictured('data:image/svg+xml;base64,UklGRg==')).toBe(false);
  expect(pictured('https://example.test/picture.webp')).toBe(false);
  expect(pictured(start.padEnd(EDITOR_PICTURE_MAX_CHARS, 'A'))).toBe(true);
  expect(pictured(start.padEnd(EDITOR_PICTURE_MAX_CHARS + 1, 'A'))).toBe(false);
});
