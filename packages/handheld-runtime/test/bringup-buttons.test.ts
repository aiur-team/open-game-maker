import { describe, expect, it, vi } from 'vitest';

import { readButtons, readYesOrNo } from '../js/bringup/buttons.js';
import { initialSteps } from '../js/bringup/report.js';

const { drain, screen } = vi.hoisted(() => ({ drain: vi.fn(() => new Int32Array()), screen: vi.fn() }));
vi.mock('../js/bringup/runtime.js', () => ({ nextFrame: async () => 0, runtime: { input: { drain } } }));
vi.mock('../js/bringup/screen.js', () => ({ screen, rect: vi.fn() }));

describe('Mini Flip direction capture', () => {
  it('uses the measured direction codes for yes and no while reporting the profile mismatch', async () => {
    const { buttons } = initialSteps(false);
    const presses = new Map([
      ['Press up', 104],
      ['Press down', 109],
    ]);
    screen.mockImplementation((_step, _title, prompt: string) => {
      const code = presses.get(prompt);
      if (code !== undefined) drain.mockReturnValueOnce(new Int32Array([code, 1]));
    });

    await readButtons(buttons, true, 'directions');

    expect(buttons.find(({ target }) => target === 'up')).toMatchObject({ expected: 103, got: [104], match: false });
    expect(buttons.find(({ target }) => target === 'down')).toMatchObject({ expected: 108, got: [109], match: false });
    expect(buttons.find(({ target }) => target === 'left')?.got).toEqual([]);

    drain.mockReturnValueOnce(new Int32Array([103, 1, 104, 1]));
    await expect(readYesOrNo(buttons)).resolves.toBe(true);
    drain.mockReturnValueOnce(new Int32Array([109, 1]));
    await expect(readYesOrNo(buttons)).resolves.toBe(false);
  });
});
