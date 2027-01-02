import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { schema } from '@ogm/db';
import { ReviewSubmission } from '@ogm/contracts';
import { eq } from 'drizzle-orm';
import { expect, it, vi } from 'vitest';

import { mintPreviewToken } from '../../src/builds/preview-token.js';
import { scanPreviewRelay } from '../../src/previews/relay.js';
import * as liveWorkspace from '../../src/previews/live-workspace.js';
import { readLiveTrack, readTrack } from '../../src/review-rounds/tracks.js';
import { answerRound, consumeRound } from '../../src/review-rounds/store.js';
import { captureRoundTrack } from '../../src/review-rounds/capture-track.js';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { submitRelayedReview } from '../../src/review-rounds/relay.js';
import { ids, world } from '../builds/fixtures.js';
import { keepPreview } from './keep-preview.fixture.js';

it('posts a live gameplay round from a granted workspace without an uploaded build or daemon', async () => {
  const home = mkdtempSync(join(tmpdir(), 'live-relay-'));
  try {
    const { deps } = world();
    deps.registry.reviewHold = async () => false;
    deps.db
      .update(schema.games)
      .set({ slug: 'demo', githubOwner: 'example', githubRepo: 'games', githubPath: 'games/demo' })
      .where(eq(schema.games.id, ids.game))
      .run();
    const workspace = join(home, 'workspace');
    const trackDir = join(workspace, 'games/demo/review/tracks');
    mkdirSync(trackDir, { recursive: true });
    writeFileSync(
      join(trackDir, 'game.json'),
      JSON.stringify({
        id: 'game',
        category: 'gameplay',
        phases: [{ id: 'prototype', ticket: '12', template: 'next' }],
      }),
    );
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', workspace, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args], {
        encoding: 'utf8',
      }).trim();
    git('init', '-q');
    git('add', 'games');
    git('commit', '-qm', 'track');
    const sha = git('rev-parse', 'HEAD');
    const live = join(workspace, 'games/demo/.gm/live');
    const version = randomUUID();
    mkdirSync(join(live, 'versions', version, 'design'), { recursive: true });
    writeFileSync(join(live, 'versions', version, 'index.html'), '<title>Demo</title>');
    writeFileSync(join(live, 'versions', version, 'design/design.json'), '{}');
    symlinkSync(`versions/${version}`, join(live, 'current'));
    const repo = 'example/games';
    const secret = 'fixture-secret';
    const grant = randomUUID();
    const repoRoot = join(home, '.config/ogm/preview-repos', createHash('sha256').update(repo).digest('hex'));
    mkdirSync(join(repoRoot, 'grants'), { recursive: true });
    writeFileSync(join(repoRoot, 'secret'), secret);
    writeFileSync(
      join(repoRoot, 'grants', `${createHash('sha256').update(workspace).digest('hex')}.json`),
      JSON.stringify({ repo, ticket: '12', game: 'demo', workspace, grant }),
    );
    const requestDir = join(workspace, '.gm/preview');
    mkdirSync(requestDir, { recursive: true });
    const [id, request] = [randomUUID(), randomUUID()];
    keepPreview(deps, ids.game, '12', sha);
    const submission = {
      id,
      ticket: '12',
      sha,
      track: 'game',
      phase: 'prototype',
      category: 'gameplay',
      question: 'Does it feel right?',
      media: [{ kind: 'build', ref: `live-${id}`, scenario: 'yard' }],
    };
    expect(await liveWorkspace.liveWorkspaceReady(workspace, 'games/demo')).toBe(true);
    const track = await readTrack(workspace, 'games/demo', sha, 'game');
    expect(track.id).toBe('game');
    let checks = 0;
    deps.registry.reviewHold = async () => ++checks > 1;
    await expect(
      submitRelayedReview(deps, 'demo', repo, submission, undefined, undefined, true, track),
    ).rejects.toThrow('review_ticket_held');
    expect(deps.db.select().from(schema.reviewRounds).all()).toHaveLength(0);
    deps.registry.reviewHold = async () => false;
    expect(
      await submitRelayedReview(deps, 'demo', repo, submission, undefined, async () => ({ id, round: 1 }), true, track),
    ).toEqual({ id, round: 1 });
    writeFileSync(
      join(requestDir, `${request}.json`),
      JSON.stringify({
        state: 'pending',
        kind: 'review',
        ticket: '12',
        slug: 'demo',
        sha,
        branch: 'main',
        token: mintPreviewToken(secret, '12', grant, 'demo'),
        submission,
      }),
    );
    await scanPreviewRelay(deps, home, async () => true);
    expect(JSON.parse(readFileSync(join(requestDir, `${request}.response`), 'utf8'))).toMatchObject({
      state: 'done',
      id,
    });
    expect(deps.db.select().from(schema.reviewRounds).get()).toMatchObject({ id, ticket: '12' });
    const legacyId = randomUUID();
    const legacyRequest = randomUUID();
    const firstLegacyTrack = await readLiveTrack(
      workspace,
      'games/demo',
      ReviewSubmission.parse({ ...submission, track: 'legacy' }),
    );
    const otherLegacyTrack = await readLiveTrack(
      workspace,
      'games/demo',
      ReviewSubmission.parse({ ...submission, ticket: '13', track: 'legacy' }),
    );
    expect(firstLegacyTrack.id).toMatch(/^legacy-[a-f0-9]{12}-ticket-12$/u);
    expect(otherLegacyTrack.id).toMatch(/^legacy-[a-f0-9]{12}-ticket-13$/u);
    const longA = await readLiveTrack(
      workspace,
      'games/demo',
      ReviewSubmission.parse({ ...submission, track: `${'a'.repeat(63)}b` }),
    );
    const longB = await readLiveTrack(
      workspace,
      'games/demo',
      ReviewSubmission.parse({ ...submission, track: `${'a'.repeat(63)}c` }),
    );
    expect(longA.id).not.toBe(longB.id);
    writeFileSync(
      join(requestDir, `${legacyRequest}.json`),
      JSON.stringify({
        state: 'pending',
        kind: 'review',
        ticket: '12',
        slug: 'demo',
        sha,
        branch: 'main',
        token: mintPreviewToken(secret, '12', grant, 'demo'),
        submission: {
          ...submission,
          id: legacyId,
          track: 'legacy',
          media: [{ kind: 'build', ref: `live-${legacyId}`, scenario: 'yard' }],
        },
      }),
    );
    await scanPreviewRelay(deps, home, async () => true);
    expect(JSON.parse(readFileSync(join(requestDir, `${legacyRequest}.response`), 'utf8'))).toMatchObject({
      state: 'done',
      id: legacyId,
    });
    expect(
      JSON.parse(
        deps.db
          .select()
          .from(schema.appMeta)
          .where(eq(schema.appMeta.key, `review:track:${legacyId}`))
          .get()!.value,
      ),
    ).toMatchObject({ id: firstLegacyTrack.id, phases: [{ ticket: '12', id: 'prototype' }] });
    expect(
      JSON.parse(
        deps.db
          .select()
          .from(schema.appMeta)
          .where(eq(schema.appMeta.key, `review:track:${id}`))
          .get()!.value,
      ),
    ).toEqual(track);
    answerRound(deps.db, ids.game, legacyId, {
      verdict: 'approved',
      source: 'command',
      at: '2026-01-02',
    });
    const reviewLog = vi.fn();
    const reviewIssues = {
      held: vi.fn().mockResolvedValue(false),
      integrated: vi.fn().mockResolvedValue(false),
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
      legacyStarted: vi.fn(),
    };
    const granted = vi.spyOn(liveWorkspace, 'grantedLiveWorkspace').mockResolvedValue(null);
    await createReviewSync({
      db: deps.db,
      clientForGame: async () => ({}) as never,
      issues: reviewIssues,
      log: reviewLog,
    })();
    granted.mockRestore();
    expect(reviewLog).not.toHaveBeenCalledWith(
      expect.objectContaining({ event: 'review_round_sync_error', roundId: legacyId }),
    );
    expect(
      deps.db
        .select()
        .from(schema.reviewDispatchIntents)
        .where(eq(schema.reviewDispatchIntents.roundId, legacyId))
        .get(),
    ).toBeDefined();
    // An open round posted before this release has no snapshot. Capture it while its grant still exists.
    deps.db
      .delete(schema.appMeta)
      .where(eq(schema.appMeta.key, `review:track:${id}`))
      .run();
    const oldRound = deps.db.select().from(schema.reviewRounds).where(eq(schema.reviewRounds.id, id)).get()!;
    await captureRoundTrack(deps, oldRound, home);
    answerRound(deps.db, ids.game, id, {
      verdict: 'needs_work',
      notes: 'blue',
      reReview: false,
      source: 'command',
      at: '2026-01-02',
    });
    consumeRound(deps.db, ids.game, id, 'run', '2026-01-03');
    writeFileSync(join(workspace, 'games/demo/change.txt'), 'blue');
    git('add', 'games/demo/change.txt');
    git('commit', '-qm', 'Apply notes');
    const changedSha = git('rev-parse', 'HEAD');
    const changedRequest = randomUUID();
    writeFileSync(
      join(requestDir, `${changedRequest}.json`),
      JSON.stringify({
        state: 'pending',
        kind: 'review-changed',
        ticket: '12',
        slug: 'demo',
        sha: changedSha,
        branch: 'main',
        token: mintPreviewToken(secret, '12', grant, 'demo'),
        submission: { id, prNumber: 123 },
      }),
    );
    await scanPreviewRelay(deps, home, async () => true);
    expect(JSON.parse(readFileSync(join(requestDir, `${changedRequest}.response`), 'utf8'))).toMatchObject({
      state: 'done',
    });
    expect(deps.db.select().from(schema.reviewRounds).get()).toMatchObject({ changedPerNotesSha: changedSha });
    expect(
      deps.db
        .select()
        .from(schema.appMeta)
        .where(eq(schema.appMeta.key, `review:changed-pr:${id}:12`))
        .get()?.value,
    ).toBe('123');
    expect(
      JSON.parse(
        deps.db
          .select()
          .from(schema.appMeta)
          .where(eq(schema.appMeta.key, `review:track:${id}`))
          .get()!.value,
      ),
    ).toEqual(track);
    rmSync(workspace, { recursive: true, force: true });
    const integrated = vi.fn().mockResolvedValue(false);
    const issues = {
      held: vi.fn().mockResolvedValue(false),
      integrated,
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
      legacyStarted: vi.fn(),
    };
    const log = vi.fn();
    await createReviewSync({ db: deps.db, clientForGame: async () => ({}) as never, issues, log })();
    expect(integrated).toHaveBeenCalledWith('example/games', changedSha, 123);
    expect(log).not.toHaveBeenCalledWith(expect.objectContaining({ event: 'review_round_sync_error', roundId: id }));
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
