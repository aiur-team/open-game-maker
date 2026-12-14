import { expect, it } from 'vitest';
import { gameToHostSchema } from '../src/bridge.js';

const message = (payload: unknown) => ({ v: 1, id: '1', t: 'host.controls', payload });

it('lets a game pick the touch controls a screen needs, with bounded names for declared control sets', () => {
  for (const layout of ['none', 'menu', 'gameplay', 'conversation']) {
    expect(gameToHostSchema.safeParse(message({ layout })).success).toBe(true);
  }
  for (const payload of [{}, { layout: 'bad name' }, { layout: false }, { visible: false }]) {
    expect(gameToHostSchema.safeParse(message(payload)).success).toBe(false);
  }
});

it('carries a count for named buttons, which the host greys at zero (#2395)', () => {
  expect(
    gameToHostSchema.safeParse(message({ layout: 'gameplay', badges: { healthPotion: 2, firePotion: 0 } })).success,
  ).toBe(true);
  for (const badges of [{ healthPotion: -1 }, { healthPotion: 1.5 }, { healthPotion: '2' }, { '': 1 }]) {
    expect(gameToHostSchema.safeParse(message({ layout: 'gameplay', badges })).success).toBe(false);
  }
});

it('carries boolean button availability separately from counts', () => {
  const payload = { layout: 'gameplay', badges: { healthPotion: 2 }, disabled: { healthPotion: true } };
  expect(gameToHostSchema.parse(message(payload))).toMatchObject({ payload });
  for (const disabled of [{ healthPotion: 'true' }, { healthPotion: 1 }, { '': true }]) {
    expect(gameToHostSchema.safeParse(message({ ...payload, disabled })).success).toBe(false);
  }
});
