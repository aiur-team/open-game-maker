import { beforeEach, expect, it, vi } from 'vitest';
import roundRoutes from '../../src/review-rounds/routes.js';
import { ids, world } from '../builds/fixtures.js';
import { asUser } from '../helpers.js';

/* The app runs at a public address and, for the same data, at a private preview address (#3724). */
const publicApp = 'https://app.example.test';
const preview = 'https://preview.example.test:8444';
const gate = vi.fn();
let check: (link: string) => Promise<Response>;

beforeEach(() => {
  const { deps, app } = world();
  deps.config.previewOrigins = [preview];
  deps.reviewPlayGate = gate.mockReset().mockReturnValue({ state: 'pass' });
  app.route('/api/v1', roundRoutes);
  check = async (link) =>
    app.request(`http://example.test/api/v1/games/${ids.game}/review-play-check?url=${encodeURIComponent(link)}`, {
      headers: asUser(ids.user),
    });
});

it.each([
  `/g/${ids.game}/review-play-test?preview=77&build=preview-1`,
  `/g/${ids.game}/play?build=b1&scenario=yard`,
  `/g/${ids.game}?mode=edit&build=b1`,
])('gives %s one verdict, whichever of the two addresses the link names', async (path) => {
  for (const origin of [publicApp, preview]) {
    const response = await check(`${origin}${path}`);
    expect(await response.json()).toEqual({ state: 'pass', url: `${publicApp}${path}` });
    expect(gate).toHaveBeenLastCalledWith(`${publicApp}${path}`, ids.user);
  }
});

it.each([
  `https://elsewhere.example/g/${ids.game}/play?build=b1`,
  `https://preview.example.test/g/${ids.game}/play?build=b1`,
  `https://someone@preview.example.test:8444/g/${ids.game}/play?build=b1`,
  `${preview}/g/${ids.game}/play?build=b1#frame`,
  `${preview}//elsewhere.example/g/${ids.game}/play?build=b1`,
  `${preview}/g/another-game/play?build=b1`,
  'about:<',
])('still refuses %s and starts no check', async (link) => {
  const response = await check(link);
  expect(response.status).toBe(400);
  expect(gate).not.toHaveBeenCalled();
});
