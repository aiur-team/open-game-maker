import type { Context } from 'hono';

import { REPORT_CAPTURE_MAX_CHARS, REPORT_STILL_OFFSETS_MS } from '@ogm/contracts';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings } from '../app/types.js';
import { actorFromPrincipal } from '../accounts/actor.js';
import { findGame } from '../games/games.js';
import { findReport, type ReportRow } from './store.js';
import { requireViewer } from './viewer.js';

/** Every still at its largest, plus room for the words, the error and the envelope. */
export const REPORT_MAX_BYTES = REPORT_STILL_OFFSETS_MS.length * REPORT_CAPTURE_MAX_CHARS + 1024 * 1024;

/** The stills stored with a report, in the order the game sent them: newest first. */
export function reportCaptures(report: Pick<ReportRow, 'capturesJson'>): { label: string; image: string }[] {
  return report.capturesJson ? (JSON.parse(report.capturesJson) as { label: string; image: string }[]) : [];
}

/** Serves one picture of a report to the game's owner or a platform admin, and to nobody else. */
export function serveStill(c: Context<ApiBindings>, pick: (report: ReportRow) => string | null | undefined) {
  const principal = requirePrincipal(c, ['user']);
  const { db } = c.get('deps');
  const report = findReport(db, c.req.param('id')!);
  requireViewer(db, actorFromPrincipal(principal), findGame(db, report.gameId));
  const image = pick(report);
  if (!image) throw new HttpError(404, 'screenshot_not_found');
  c.header('Cache-Control', 'private, no-store');
  c.header('Content-Type', 'image/webp');
  c.header('X-Content-Type-Options', 'nosniff');
  return c.body(Buffer.from(image.split(',')[1]!, 'base64'));
}
