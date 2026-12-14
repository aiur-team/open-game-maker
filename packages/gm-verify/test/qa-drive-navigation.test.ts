import { expect, it } from 'vitest';
import type { Frame, Response } from 'playwright';
import { recordLocalGameNavigation } from '../src/qa/drive.js';

it('records the authenticated bootstrap status only for its own navigating game frame', () => {
  const game = {} as Frame;
  const other = {} as Frame;
  const statuses = new WeakMap<Frame, number>();
  const response = (url: string, frame: Frame, status: number, navigation = true) =>
    ({
      url: () => url,
      status: () => status,
      request: () => ({ frame: () => frame, isNavigationRequest: () => navigation }),
    }) as unknown as Response;
  recordLocalGameNavigation(
    response('https://games.example.test/frame-bootstrap/game/build/index.html', game, 200),
    'https://app.example.test',
    statuses,
  );
  recordLocalGameNavigation(
    response('https://games.example.test/frame-bootstrap/other/build/index.html', other, 503),
    'https://app.example.test',
    statuses,
  );
  recordLocalGameNavigation(
    response('https://games.example.test/frame-bootstrap/game/build/index.html', game, 404, false),
    'https://app.example.test',
    statuses,
  );
  recordLocalGameNavigation(
    response('https://app.example.test/frame-bootstrap/game/build/index.html', game, 404),
    'https://app.example.test',
    statuses,
  );
  expect(statuses.get(game)).toBe(200);
  expect(statuses.get(other)).toBe(503);
});
