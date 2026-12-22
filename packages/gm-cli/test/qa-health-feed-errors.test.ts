import { describe, expect, it } from 'vitest';
import { expectedHealthHttpError } from '../src/qa-health-check.js';

const app = 'https://app.example.test';
const check = (role: string, method: string, path: string, status: number, actual: string, error: string) =>
  expectedHealthHttpError(role, method, `${app}${path}`, app, status, 'g1', false, actual, error);

describe('health check notification feed errors', () => {
  // A creator's health session has no agent proof, and the app's notification feed polls every visible game's
  // rounds and previews: those agent routes answer fresh_sign_in_required, which says nothing about the game (#3486).
  it('accepts fresh sign-in refusals for any game feed read by a non-player session', () => {
    for (const path of ['/api/v1/games/g2/review-rounds', '/api/v1/games/g1/previews']) {
      for (const role of ['owner', 'maker', 'admin'])
        expect(check(role, 'GET', path, 401, role, 'fresh_sign_in_required')).toBe(true);
      expect(check('admin', 'GET', path, 401, 'admin', 'unauthenticated')).toBe(false);
      expect(check('admin', 'GET', path, 401, 'maker', 'fresh_sign_in_required')).toBe(false);
      expect(check('admin', 'POST', path, 401, 'admin', 'fresh_sign_in_required')).toBe(false);
      expect(check('admin', 'GET', path, 500, 'admin', 'fresh_sign_in_required')).toBe(false);
      expect(check('player', 'GET', path, 401, 'player', 'fresh_sign_in_required')).toBe(false);
    }
    expect(check('admin', 'GET', '/api/v1/games/g2/review-rounds/r1', 401, 'admin', 'fresh_sign_in_required')).toBe(
      false,
    );
  });

  it("refuses the owner's fresh sign-in denial outside those reads, on another origin or in another role", () => {
    const owner = (path: string, method = 'GET', actual = 'owner', error = 'fresh_sign_in_required') =>
      check('owner', method, path, 401, actual, error);
    const feed = '/api/v1/games/g2/review-rounds';
    expect(owner(feed)).toBe(true);
    expect(owner(feed, 'POST')).toBe(false);
    expect(owner(feed, 'GET', 'qa')).toBe(false);
    expect(owner(feed, 'GET', 'maker')).toBe(false);
    expect(owner(feed, 'GET', 'owner', 'unauthenticated')).toBe(false);
    for (const path of ['/api/v1/me', '/api/v1/games/g1/play', '/api/v1/games/g1/saves', `${feed}/r1`])
      expect(owner(path)).toBe(false);
    for (const origin of ['https://games.example.test', 'http://app.example.test', 'https://app.example.test:8443'])
      expect(
        expectedHealthHttpError(
          'owner',
          'GET',
          `${origin}${feed}`,
          app,
          401,
          'g1',
          false,
          'owner',
          'fresh_sign_in_required',
        ),
      ).toBe(false);
  });
});
