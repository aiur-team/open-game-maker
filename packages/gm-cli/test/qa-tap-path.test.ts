import { describe, expect, it, vi } from 'vitest';
import { tapGameStep } from '../src/qa-tap-path.js';

describe('game title tap path', () => {
  it('taps a host control through the shell page', async () => {
    const tap = vi.fn();
    const button = { and: () => button, filter: () => button, first: () => button, tap };
    const page = { getByRole: () => button, locator: () => button } as unknown as Parameters<typeof tapGameStep>[0];
    await tapGameStep(page, {} as Parameters<typeof tapGameStep>[1], 'host:confirm', 3000);
    expect(tap).toHaveBeenCalledWith({ timeout: 3000 });
  });

  it('taps canvas coordinates using the displayed canvas size', async () => {
    const tap = vi.fn();
    const locator = {
      filter: () => locator,
      first: () => locator,
      boundingBox: async () => ({ width: 200, height: 100 }),
      tap,
    };
    const frame = { locator: () => locator } as unknown as Parameters<typeof tapGameStep>[1];
    await tapGameStep({} as Parameters<typeof tapGameStep>[0], frame, '@0.5,0.8', 3000);
    expect(tap).toHaveBeenCalledWith({ position: { x: 100, y: 80 }, force: true, timeout: 3000 });
  });

  it('rejects coordinates outside the canvas', async () => {
    const frame = {} as Parameters<typeof tapGameStep>[1];
    await expect(tapGameStep({} as Parameters<typeof tapGameStep>[0], frame, '@1.1,0.5', 3000)).rejects.toThrow(
      'invalid normalized canvas tap coordinates',
    );
  });

  it.each(['type:', 'type: Kevin', 'type:-1', 'type:a@b', 'type:Zoë', `type:${'a'.repeat(25)}`])(
    'types only a short plain text, not "%s"',
    async (step) => {
      const nowhere = {} as Parameters<typeof tapGameStep>[0];
      const frame = {} as Parameters<typeof tapGameStep>[1];
      await expect(tapGameStep(nowhere, frame, step, 3000)).rejects.toThrow('type: takes up to 24 plain letters');
    },
  );
});
