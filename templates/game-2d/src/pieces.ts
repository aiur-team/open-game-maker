import type { Patch, PlacementResult } from '@ogm/contracts';

import type { TemplateContext } from './game.js';
import { GROUND_Y, PLAYER_HEIGHT, PLAYER_WIDTH, startsOf, type Platform } from './state.js';

const WIDTH = 160;
const HEIGHT = 24;

const isPlayerAt = (at: { x: number; y: number }, x: number, y: number) =>
  Math.abs(x - at.x) <= PLAYER_WIDTH / 2 && y >= at.y && y <= at.y + PLAYER_HEIGHT;

/** What stands at a point of the level, by id. A start is there only while the level is edited. */
export function piecesAt({ design, editing, state }: TemplateContext, x: number, y: number): string[] {
  const found = [...(editing?.() ? startsOf(design) : [])].filter((start) => isPlayerAt(start, x, y));
  const players = [...state.players.values()].filter(({ pos }) => isPlayerAt(pos, x, y));
  const platforms = state.platforms.filter(
    (platform) =>
      Math.abs(x - platform.x) <= platform.width / 2 && y >= platform.y && y <= platform.y + platform.height,
  );
  return [...found, ...players, ...platforms].map(({ id }) => id);
}

const hits = (platform: Platform, x: number, y: number) =>
  Math.abs(x - platform.x) < (WIDTH + platform.width) / 2 && Math.abs(y - platform.y) < (HEIGHT + platform.height) / 2;

/** Whether a start or a platform can be put there. */
export function pieceFits({ design, state }: TemplateContext, prefab: string, x: number, y: number): PlacementResult {
  if (prefab !== 'platform' && prefab !== 'start') return { ok: false, reason: 'unknown prefab' };
  const [side, height] = prefab === 'start' ? [PLAYER_WIDTH / 2, PLAYER_HEIGHT] : [WIDTH / 2, HEIGHT];
  if (x < side || x > design.globals['level.width'] - side || y < 0 || y > GROUND_Y - height)
    return { ok: false, reason: 'outside level bounds' };
  if (prefab === 'platform' && state.platforms.some((platform) => hits(platform, x, y)))
    return { ok: false, reason: 'overlaps an existing platform' };
  return { ok: true };
}

/** The level is drawn anew for its width and its pieces; `updateScenery` redraws a piece of scenery by itself. */
export const redrawsLevel = ({ path: [section, key, , prop] }: Patch) =>
  section === 'entities' ? !String(prop ?? '').startsWith('scenery.') : key === 'level.width';
