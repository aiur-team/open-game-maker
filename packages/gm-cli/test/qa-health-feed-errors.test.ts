import { describe, expect, it } from 'vitest';
import { expectedHealthHttpError } from '../src/qa-health-check.js';

const app = 'https://app.example.test';
const check = (role: string, method: string, path: string, status: number, actual: string, error: string) =>
  expectedHealthHttpError(role, method, `${app}${path}`, app, status, 'g1', false, actual, error);

describe('health check notification feed errors', () => {
  // An admin or maker health session has no agent proof, and the app's notification feed polls every visible game's
  // rounds and previews: those agent routes answer fresh_sign_in_required, which says nothing about the game (#3486).
  it('accepts fresh sign-in refusals for any game feed read by a non-player session', () => {
    for (const path of ['/api/v1/games/g2/review-rounds', '/api/v1/games/g1/previews']) {
      for (const role of ['maker', 'admin'])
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
});
