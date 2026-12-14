import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '@ogm/config';

import { createReviewSync } from '../../src/review-rounds/runner.js';
import { createQaAiurClient, withQaAiur } from '../../src/qa/aiur.js';
import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';
import { signIn } from '../auth-helpers.js';

const { OGM_QA_AIUR_RELEASE_DIR: release } = loadEnv('qa-daemon-test', {
  OGM_QA_AIUR_RELEASE_DIR: { kind: 'path', required: false },
} as const);

describe.skipIf(!release)('isolated review daemon', () => {
  it('delivers the real API review and Command verdicts to the daemon and its inert worker', async () => {
    const { startQaReviewDaemon } = await import('../../dist/qa/daemon.js');
    const daemon = await startQaReviewDaemon(release!);
    try {
      const deps = makeDeps();
      deps.qaReviewDaemon = daemon;
      deps.qaReviewDaemonLease = 'a'.repeat(32);
      const qa = createQaAiurClient(
        deps.db,
        () => deps.blobStore,
        () => deps.qaReviewDaemon,
      );
      const lookup = withQaAiur(deps.db, qa, async () => {
        throw new Error('unexpected game');
      });
      deps.aiurClientForGame = lookup;
      const { app } = await makeApp(deps);
      const internal = (path: string, init: RequestInit = {}) =>
        app.request(path, {
          ...init,
          headers: {
            'content-type': 'application/json',
            'x-ogm-internal': INTERNAL_TOKEN,
            'x-ogm-qa-daemon-lease': 'a'.repeat(32),
            ...init.headers,
          },
        });
      const session = await internal('/internal/qa/session', {
        method: 'POST',
        body: JSON.stringify({ email: 'qa-health-maker@app.example.test' }),
      });
      expect(session.status).toBe(200);
      const account = (await session.json()) as { userId: string; gameId: string };
      const signed = await signIn(
        app,
        () => deps.sqlite.prepare('SELECT text FROM mail_outbox ORDER BY created_at').all() as { text: string }[],
        'qa-health-maker@app.example.test',
      );
      deps.config.instanceOwnerId = account.userId;
      const cookie = { cookie: signed.session, 'content-type': 'application/json' };
      const dir = new URL('../../../../packages/gm-cli/qa/review-e2e/', import.meta.url);
      const media = {
        still: (await readFile(new URL('still.png', dir))).toString('base64'),
        clip: (await readFile(new URL('clip.mp4', dir))).toString('base64'),
        audio: (await readFile(new URL('sound.mp3', dir))).toString('base64'),
      };
      const seen = new Set<string>();
      for (let i = 0; i < 4; i++) {
        const run = `integration-${861 + i}`;
        const seeded = await internal('/internal/qa/review-fixtures', {
          method: 'POST',
          body: JSON.stringify({ run, media, daemonLease: 'a'.repeat(32) }),
        });
        expect(seeded.status, `seeding ${run}`).toBe(201);
        const fixture = (await seeded.json()) as { gameId: string; roundId: string; decisionId: string; mode: string };
        expect(fixture.mode).toBe('daemon');
        expect(seen.has(fixture.decisionId)).toBe(false);
        seen.add(fixture.decisionId);
        const commands = await app.request('/api/v1/me/commands', { headers: cookie });
        const feed = (await commands.json()) as {
          commands: { decision_id: string; options: { media?: unknown; audio?: unknown }[] }[];
        };
        const options = feed.commands.find((item) => item.decision_id === fixture.decisionId)?.options;
        expect((await qa.decisions()).map((item) => item.decision_id)).toEqual([fixture.decisionId]);
        expect(options).toHaveLength(3);
        expect(options?.every((option) => option.media || option.audio)).toBe(true);

        const review = await app.request(`/api/v1/games/${fixture.gameId}/review-rounds/${fixture.roundId}/answer`, {
          method: 'POST',
          headers: cookie,
          body: JSON.stringify({ verdict: 'needs_work', note: 'QA note' }),
        });
        expect(review.status).toBe(200);
        const picked = await app.request(`/api/v1/games/${fixture.gameId}/commands/${fixture.decisionId}/answer`, {
          method: 'POST',
          headers: cookie,
          body: JSON.stringify({
            option_id: 'b',
            version: 1,
            review: { likes: ['b'], dislikes: [], notes: 'QA pick' },
          }),
        });
        expect(picked.status).toBe(200);
        const sync = createReviewSync({ db: deps.db, clientForGame: lookup, issues: {} as never, log: deps.log });
        await sync();
        const end = Date.now() + 45_000;
        let report: {
          round?: { dispatch: string | null };
          received: { kind: string; reason?: string; option?: string; response?: string }[];
        } = {
          received: [],
        };
        do {
          const response = await internal(`/internal/qa/review-fixtures/${run}`);
          expect(response.status).toBe(200);
          report = (await response.json()) as typeof report;
          expect(report.round?.dispatch, `dispatch for ${run}`).toBe('delivered');
          if (report.received.some((item) => item.kind === 'rework')) break;
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        } while (Date.now() < end);
        const answer = report.received.find((item) => item.kind === 'answer');
        expect(JSON.parse(answer?.response ?? '{}')).toMatchObject({
          answers: [{ option_id: 'b', verdict: 'like' }],
          notes: 'QA pick',
        });
        expect(report.received, `rework delivery for ${run}`).toContainEqual(
          expect.objectContaining({ kind: 'rework', reason: expect.stringContaining('QA note') }),
        );
        expect((await internal(`/internal/qa/review-fixtures/${run}`, { method: 'DELETE' })).status).toBe(200);
      }
    } finally {
      await daemon.stop();
    }
  }, 400_000);
});
