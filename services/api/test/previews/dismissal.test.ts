import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AiurClient } from '@ogm/aiur-client';
import { schema } from '@ogm/db';
import { expect, it, vi } from 'vitest';
import {
  answerPreview,
  dismissStandalonePreview,
  restoreStandalonePreview,
  settlePreviewDismissal,
} from '../../src/previews/store.js';
import { createReviewSync } from '../../src/review-rounds/runner.js';
import { deliverySourceMatches } from '../../src/review-rounds/delivery-source.js';
import { recordTaskSource } from '../../src/review-rounds/task-provenance.js';
import { configured } from '../commands/review-delivery-fixtures.js';
import { GAME, seedDesignGame } from '../design-decisions/fixtures.js';
import { makeDeps } from '../helpers.js';

it('allows undo of a standalone preview and delivers it after the window', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  configured(deps, GAME);
  recordTaskSource(deps.db, GAME, 'preview', 'build-1', '42');
  const dir = join(deps.config.gamesRoot, '.previews', GAME);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '42.json'),
    JSON.stringify({
      gameId: GAME,
      ticket: '42',
      branchId: 'main',
      buildId: 'build-1',
      sha: 'a'.repeat(40),
      createdAt: '2026-01-01T00:00:00Z',
      answered: false,
      accessId: 'access',
      accessExpiresAt: '2099-01-01T00:00:00Z',
    }),
  );
  expect(await dismissStandalonePreview(deps, GAME, '42', 'build-1')).toBeTruthy();
  expect(await answerPreview(deps, GAME, '42', 'build-1', 'approval', 'looks right', undefined)).toBe(false);
  expect(await restoreStandalonePreview(deps, GAME, '42', 'build-1')).toBe(true);
  expect(deps.db.select().from(schema.previewDismissals).all()).toHaveLength(0);
  const at = await dismissStandalonePreview(deps, GAME, '42', 'build-1');
  let clock = Date.parse(at!) + 4999;
  const message = vi.fn().mockResolvedValue({});
  const issues = {
    held: vi.fn(),
    legacyStarted: vi.fn(),
    integrated: vi.fn(),
    setFidelity: vi.fn(),
    close: vi.fn(),
    cancel: vi.fn(),
  };
  const sync = createReviewSync({
    db: deps.db,
    issues,
    clientForGame: async () => ({ message }) as unknown as AiurClient,
    sourceMatches: (source, repo, daemon) => deliverySourceMatches(deps, source, repo, daemon),
    settlePreviewDismissal: (game, ticket, build, deliveredAt) =>
      settlePreviewDismissal(deps, game, ticket, build, deliveredAt),
    log: () => {},
    now: () => clock,
  });
  await sync();
  expect(message).not.toHaveBeenCalled();
  clock++;
  await sync();
  expect(message).toHaveBeenCalledWith(
    '42',
    expect.stringContaining('Verdict: dismissed'),
    'preview-dismissed:build-1',
    expect.any(AbortSignal),
  );
  expect(deps.db.select().from(schema.previewDismissals).get()?.deliveredAt).toBeTruthy();
  expect(deps.db.select().from(schema.reviewAnswerGuards).all()).toHaveLength(1);
});

it('does not hide a newer preview when an older dismissal is delivered', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const dir = join(deps.config.gamesRoot, '.previews', GAME);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '42.json'),
    JSON.stringify({
      gameId: GAME,
      ticket: '42',
      branchId: 'main',
      buildId: 'new-build',
      sha: 'b'.repeat(40),
      createdAt: '2026-01-02T00:00:00Z',
      answered: false,
      accessId: 'access',
      accessExpiresAt: '2099-01-01T00:00:00Z',
    }),
  );
  deps.db
    .insert(schema.previewDismissals)
    .values({ buildId: 'old-build', gameId: GAME, ticket: '42', dismissedAt: '2026-01-01T00:00:00Z' })
    .run();
  await settlePreviewDismissal(deps, GAME, '42', 'old-build', '2026-01-02T00:00:01Z');
  expect(deps.db.select().from(schema.reviewAnswerGuards).all()).toHaveLength(0);
  expect(deps.db.select().from(schema.previewDismissals).get()?.deliveredAt).toBeTruthy();
});

it('rejects dismissal while an existing verdict awaits delivery', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  const dir = join(deps.config.gamesRoot, '.previews', GAME);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, '42.json'),
    JSON.stringify({
      gameId: GAME,
      ticket: '42',
      branchId: 'main',
      buildId: 'build-1',
      sha: 'a'.repeat(40),
      createdAt: '2026-01-01T00:00:00Z',
      answered: false,
      accessId: 'access',
      accessExpiresAt: '2099-01-01T00:00:00Z',
    }),
  );
  deps.db.insert(schema.appMeta).values({ key: 'review:preview-verdict:build-1', value: 'approval' }).run();
  expect(await dismissStandalonePreview(deps, GAME, '42', 'build-1')).toBeNull();
  expect(deps.db.select().from(schema.previewDismissals).all()).toEqual([]);
});

it('does not hold the review poller while a dismissal message is pending', async () => {
  const deps = makeDeps();
  seedDesignGame(deps);
  configured(deps, GAME);
  recordTaskSource(deps.db, GAME, 'preview', 'build-1', '42');
  deps.db
    .insert(schema.previewDismissals)
    .values({ buildId: 'build-1', gameId: GAME, ticket: '42', dismissedAt: '2026-01-01T00:00:00Z' })
    .run();
  const message = vi.fn(() => new Promise<never>(() => {}));
  const sync = createReviewSync({
    db: deps.db,
    issues: {
      held: vi.fn(),
      legacyStarted: vi.fn(),
      integrated: vi.fn(),
      setFidelity: vi.fn(),
      close: vi.fn(),
      cancel: vi.fn(),
    },
    clientForGame: async () => ({ message }) as unknown as AiurClient,
    sourceMatches: (source, repo, daemon) => deliverySourceMatches(deps, source, repo, daemon),
    backgroundDeliveries: true,
    log: () => {},
  });
  await sync();
  await vi.waitFor(() => expect(message).toHaveBeenCalledOnce());
  expect(deps.db.select().from(schema.previewDismissals).get()?.deliveredAt).toBeNull();
});
