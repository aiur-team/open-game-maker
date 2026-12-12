import { stat } from 'node:fs/promises';

import { SAVE_QR_MAX_ENVELOPE_BYTES } from '@gm/device-sync/save-qr';
import { decodeSaveQrEnvelope } from '@gm/device-sync/save-qr-decode';
import { gameManifestSchema } from '@ogm/contracts';
import type { SaveRecord } from '@ogm/contracts/scores';
import { buildDir, isComplete, resolveFile } from '@ogm/games-host/layout';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';

import { HttpError } from '../app/errors.js';
import { requirePrincipal } from '../app/principal.js';
import type { ApiBindings, AppDeps } from '../app/types.js';
import { parseBody } from '../app/validate.js';
import { currentPublishedBuild } from '../artifacts/published.js';
import { createRateLimiter } from '../auth/rate-limit.js';
import { ingestDeviceRecords } from '../devices/ingest.js';
import { actorForDevice, findDevice, findPlayableGame } from '../devices/store.js';
import { verifySignature } from '../devices/verify.js';
import { readJson } from '../exports/store.js';

export const prefix = '/api/v1/me';

const requestSchema = z.strictObject({
  payload: z
    .string()
    .min(1)
    .max(Math.ceil((SAVE_QR_MAX_ENVELOPE_BYTES * 4) / 3)),
  preview: z.boolean().optional(),
});
const limits = new WeakMap<AppDeps, ReturnType<typeof createRateLimiter>>();

export function setup(deps: AppDeps): void {
  limits.set(deps, createRateLimiter(60, 60_000));
}

function saveFromPayload(payload: string): SaveRecord {
  const envelope = Buffer.from(payload, 'base64url');
  const record = envelope.toString('base64url') === payload ? decodeSaveQrEnvelope(envelope) : null;
  if (!record) throw new HttpError(400, 'invalid_save_claim');
  return record;
}

function authorizedSource(deps: AppDeps, record: SaveRecord, userId: string): string {
  const actor = actorForDevice(deps.db, { kind: 'device', userId, deviceId: record.device });
  const game = findPlayableGame(deps.db, actor, record.game);
  if (!game || game.delistedAt !== null) throw new HttpError(404, 'game_not_playable');

  const source = deps.sqlite
    .prepare<[string, string], { branch: string }>(
      `SELECT br.name AS branch FROM builds b
       JOIN branches br ON br.id = b.branch_id AND br.game_id = b.game_id
       WHERE b.game_id = ? AND b.id = ? AND b.status = 'tested' AND b.artifact = 'present'`,
    )
    .get(game.id, record.build);
  if (!source) throw new HttpError(404, 'unknown_build');

  // Offline handheld exports may come from an older published build.
  if (deps.config.artifactReleaseGate || record.release !== undefined) {
    const release = deps.sqlite
      .prepare<[string, string, string | null], { id: string }>(
        `SELECT r.id FROM releases r
         JOIN override_snapshots s ON s.id = r.snapshot_id AND s.game_id = r.game_id AND s.build_id = r.build_id
         WHERE r.game_id = ? AND r.build_id = ? AND r.id = coalesce(?, r.id) LIMIT 1`,
      )
      .get(game.id, record.build, record.release ?? null);
    if (!release) throw new HttpError(404, record.release === undefined ? 'unknown_build' : 'unknown_release');
  } else if (source.branch !== 'main') {
    throw new HttpError(404, 'unknown_build');
  }

  const webBuild = currentPublishedBuild(deps, game.id);
  if (!webBuild) throw new HttpError(404, 'no_playable_build');
  return webBuild;
}

async function publishedManifest(directory: string) {
  const file = await resolveFile(directory, 'manifest.json');
  if (!file) return undefined;
  const manifest = gameManifestSchema.safeParse(await readJson(file));
  return manifest.success ? manifest.data : undefined;
}

async function checkArtifacts(deps: AppDeps, record: SaveRecord, webBuild: string): Promise<void> {
  const web = buildDir(deps.config.gamesRoot, record.game, webBuild);
  const entry = await resolveFile(web, 'index.html');
  const entryInfo = entry ? await stat(entry).catch(() => undefined) : undefined;
  if (!entryInfo?.isFile() || !(await isComplete(web))) throw new HttpError(404, 'no_playable_build');
  const source = await publishedManifest(buildDir(deps.config.gamesRoot, record.game, record.build));
  if (!source?.saves || source.saveSchema !== record.saveSchemaVersion) {
    throw new HttpError(422, 'unsupported_save_schema');
  }
  const target = webBuild === record.build ? source : await publishedManifest(web);
  // The published manifest cannot prove that the running web game provides a migration hook.
  if (!target?.saves || target.saveSchema !== source.saveSchema) {
    throw new HttpError(422, 'incompatible_save_schema');
  }
  if (record.slot !== 'auto' && !target.manualSaveSlots) throw new HttpError(422, 'incompatible_save_slot');
}

export default new Hono<ApiBindings>().post(
  '/save-claims',
  async (c, next) => {
    c.header('cache-control', 'no-store');
    await next();
  },
  bodyLimit({ maxSize: 4 * 1024, onError: (c) => c.json({ error: 'payload_too_large' }, 413) }),
  async (c) => {
    const { userId } = requirePrincipal(c, ['user']);
    const deps = c.get('deps');
    if (c.req.header('content-type')?.split(';', 1)[0]?.trim().toLowerCase() !== 'application/json') {
      throw new HttpError(415, 'json_required');
    }
    if (!limits.get(deps)!(userId)) throw new HttpError(429, 'rate_limited');

    const { payload, preview = false } = await parseBody(c, requestSchema);
    const record = saveFromPayload(payload);
    const device = findDevice(deps.db, record.device);
    if (!device || device.revokedAt !== null || device.userId !== userId) throw new HttpError(404, 'device_not_found');
    if (!verifySignature(record, device.publicKey)) throw new HttpError(422, 'bad_signature');

    const webBuild = authorizedSource(deps, record, userId);
    await checkArtifacts(deps, record, webBuild);
    const result = deps.sqlite
      .transaction(() => {
        // Manifest reads yield. Make sure the authorized target still matches before ingest.
        if (authorizedSource(deps, record, userId) !== webBuild) throw new HttpError(409, 'web_build_changed');
        const {
          results: [outcome],
        } = ingestDeviceRecords(deps, {
          device,
          accountUserId: userId,
          source: 'qr',
          records: [record],
          dryRun: preview,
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
        switch (outcome?.status) {
          case 'save_applied':
            return { status: 'applied' };
          case 'save_conflict':
            return { status: 'pending', importId: preview ? undefined : outcome.importId };
          case 'duplicate': {
            const pending = deps.sqlite
              .prepare<[string, string, number], { id: string }>(
                `SELECT id FROM save_imports WHERE user_id = ? AND device_id = ? AND client_seq = ? AND status = 'pending'`,
              )
              .get(userId, device.id, record.seq);
            return { status: 'already_imported', importId: pending?.id };
          }
          case 'rejected':
            if (outcome.reason === 'seq_reused') throw new HttpError(409, 'seq_reused');
            throw new HttpError(422, 'save_claim_rejected');
          default:
            throw new Error('Unexpected save claim outcome');
        }
      })
      .immediate();
    return c.json(result);
  },
);
