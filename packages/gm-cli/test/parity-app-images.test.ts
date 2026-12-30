import { expect, it, vi } from 'vitest';

import { checkAppImage } from '../src/look/parity-app-images.js';

const PIXEL = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

async function check(body: Buffer, loads = false) {
  const errors = new Set<string>();
  const evaluate = vi.fn().mockResolvedValue(loads);
  await checkAppImage({ evaluate }, { url: () => 'http://127.0.0.1/a.jpg', body: async () => body }, errors);
  return { errors: [...errors], again: evaluate.mock.calls.length };
}

it('loads a picture that came back without bytes once more, and names it when that fails too', async () => {
  expect(await check(Buffer.alloc(0), true)).toEqual({ errors: [], again: 1 });
  expect(await check(Buffer.alloc(0))).toEqual({ errors: ['app image came back empty twice: /a.jpg'], again: 1 });
});

it('fails a broken picture at once', async () => {
  expect(await check(PIXEL)).toEqual({ errors: [], again: 0 });
  expect(await check(Buffer.from('not a picture'), true)).toEqual({
    errors: ['app image failed to decode: /a.jpg'],
    again: 0,
  });
});
