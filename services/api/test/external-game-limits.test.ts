import { expect, it } from 'vitest';

import { withCheckoutSlot } from '../src/external-games/checkout-limit.js';

it('bounds concurrent checkout inspections and releases slots after failure', async () => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const running = Array.from({ length: 4 }, () =>
    withCheckoutSlot(async () => {
      await gate;
    }),
  );
  await expect(withCheckoutSlot(async () => {})).rejects.toMatchObject({ status: 503 });
  release();
  await Promise.all(running);
  await expect(
    withCheckoutSlot(async () => {
      throw new Error('failed');
    }),
  ).rejects.toThrow('failed');
  await expect(withCheckoutSlot(async () => 'ok')).resolves.toBe('ok');
});
