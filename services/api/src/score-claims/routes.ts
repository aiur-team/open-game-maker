import { decodeScoreClaim, MAX_SCORE_CLAIM_PAYLOAD_LENGTH } from '@gm/device-sync/qr-decode';
import type { ScoreRecord } from '@ogm/contracts/scores';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { ingestDeviceRecords } from '../devices/ingest.js';
import { actorForDevice, findDevice, findPlayableGame } from '../devices/store.js';
import { verifySignature } from '../devices/verify.js';
import { gameMedia } from '../games/media.js';

export const prefix = '/api/v1/me';

const requestSchema = z.strictObject({
  payload: z.string().min(1).max(MAX_SCORE_CLAIM_PAYLOAD_LENGTH),
  preview: z.boolean().optional(),
});
const limits = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();

export function setup(deps: AppDeps): void {
  limits.set(deps, createRateLimiter(60, 60_000));
}

function scoreFromPayload(payload: string): ScoreRecord {
  try {
    return decodeScoreClaim(payload);
  } catch {
    throw new HttpError(400, 'invalid_score_claim');
  }
}

export default new Hono<ApiBindings>().post(
  '/score-claims',
  bodyLimit({ maxSize: 2 * 1024, onError: (c) => c.json({ error: 'payload_too_large' }, 413) }),
  async (c) => {
    c.header('cache-control', 'no-store');
    const principal = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    if (c.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
      throw new HttpError(415, 'json_required');
    }
    if (!limits.get(deps)!(principal.userId)) throw new HttpError(429, 'rate_limited');

    const { payload, preview = false } = await parseBody(c, requestSchema);
    const record = scoreFromPayload(payload);
    const device = findDevice(deps.db, record.device);
    if (!device || device.revokedAt !== null || device.userId !== principal.userId) {
      throw new HttpError(404, 'device_not_found');
    }
    if (!verifySignature(record, device.publicKey)) throw new HttpError(422, 'bad_signature');

    const actor = actorForDevice(deps.db, { kind: 'device', userId: principal.userId, deviceId: device.id });
    const game = findPlayableGame(deps.db, actor, record.game);
    if (!game) throw new HttpError(404, 'game_not_playable');
    const media = await gameMedia(deps, [game.id], { principal, headers: c.req.raw.headers });

    const { results } = ingestDeviceRecords(deps, {
      device,
      accountUserId: principal.userId,
      source: 'qr',
      records: [record],
      dryRun: preview,
      // The QR carries only a score. Ingest uses the existing profile mapping.
      header: {
        v: 1,
        type: 'header',
        device: device.id,
        publicKey: device.publicKey,
        fromSeq: record.seq,
        toSeq: record.seq,
        runtime: device.runtime ?? 'unknown',
        profiles: [],
      },
    });

    return c.json({
      results,
      device: { known: true, name: device.name },
      score: {
        gameId: game.id,
        gameTitle: game.title,
        coverUrl: media.get(game.id)?.coverUrl ?? null,
        boardKey: record.board,
        value: record.value,
        playerName: record.player,
        at: record.at,
      },
    });
  },
);
