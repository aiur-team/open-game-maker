import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { env, execPath } from 'node:process';
import { fileURLToPath } from 'node:url';

import { expect, test } from '@playwright/test';
import { build as bundle } from 'esbuild';

import { asUser, installUsers } from '../../../services/api/test/helpers';
import { startLocalApi } from '../../../services/api/test/system/local-api';
import { localProvisioner } from '../../../services/api/test/system/local-provisioner';
import { registerScoreFixture, scoreFixtureBuild } from '../../../services/api/test/system/score-game';
import { startLocalGamesHost } from '../../../services/games-host/test/system/local-host';
import { installAuthRoutes } from './fixtures/auth-routes';
import { createLocalInstance } from './support/local-instance';

const webOrigin = 'http://127.0.0.1:43179';

test('published scores survive a reload and an offline submit syncs on reconnect', async ({ browser }) => {
  test.setTimeout(150_000);
  const root = mkdtempSync(join(tmpdir(), 'ogm-scores-system-'));
  let api: Awaited<ReturnType<typeof startLocalApi>> | undefined;
  let host: Awaited<ReturnType<typeof startLocalGamesHost>> | undefined;
  let web: ChildProcess | undefined;
  try {
    api = await startLocalApi(root);
    const { config } = api.deps;
    const { gameId, buildId } = scoreFixtureBuild;
    const doc = { schemaVersion: 1, globals: {}, entities: {} };
    const artifactPath = join(config.gamesRoot, gameId, buildId);
    const fixture = new URL('./fixtures/score-game/', import.meta.url);
    mkdirSync(join(artifactPath, 'design'), { recursive: true });
    writeFileSync(join(artifactPath, '.complete'), '');
    writeFileSync(join(artifactPath, 'design/design.json'), JSON.stringify(doc));
    for (const file of ['index.html', 'manifest.json']) copyFileSync(new URL(file, fixture), join(artifactPath, file));
    await bundle({
      entryPoints: [fileURLToPath(new URL('game.ts', fixture))],
      bundle: true,
      format: 'esm',
      target: 'es2022',
      define: { __GM_BUILD__: JSON.stringify('published') },
      outfile: join(artifactPath, 'game.js'),
    });
    const storedScores = registerScoreFixture(api.deps, api.userId, artifactPath);

    host = await startLocalGamesHost(config.gamesRoot, webOrigin);
    web = await startWeb(api.origin);
    const context = await browser.newContext({
      serviceWorkers: 'block',
      reducedMotion: 'reduce',
      extraHTTPHeaders: { 'x-test-user': api.userId },
    });
    context.setDefaultTimeout(20_000);
    try {
      const page = await context.newPage();
      const accountId = api.userId;
      const apiOrigin = api.origin;
      await context.route(`${webOrigin}/api/**`, async (route) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/api/v1/notifications/stream') return route.fulfill({ status: 204 });
        await route.fulfill({
          response: await route.fetch({
            url: `${apiOrigin}${url.pathname}${url.search}`,
            headers: { ...route.request().headers(), 'x-test-user': accountId },
          }),
        });
      });
      await page.route('**/auth/get-session*', (route) =>
        route.fulfill({
          json: {
            user: { id: accountId, name: 'Score Player', email: 'creator@example.test' },
            session: { id: 's-scores', userId: accountId, expiresAt: new Date(Date.now() + 86_400_000).toISOString() },
          },
        }),
      );
      await page.route('**/api/v1/artifacts/grant', (route) => route.fulfill({ json: { grant: 'g'.repeat(43) } }));
      const gamesOrigin = host.origin;
      await context.route(
        (url) => url.hostname === '127.0.0.1' && url.origin !== webOrigin && url.origin !== apiOrigin,
        async (route) => {
          const url = new URL(route.request().url());
          await route.fulfill({ response: await route.fetch({ url: `${gamesOrigin}${url.pathname}${url.search}` }) });
        },
      );
      const playUrl = `${webOrigin}/g/${gameId}`;
      await page.goto(playUrl, { waitUntil: 'domcontentloaded' });
      const frame = page.frameLocator('iframe').first();
      // The shell may replace a loading draft frame while it resolves the published build.
      const published = frame.locator('body[data-score-host="persistent"]');
      const input = published.getByLabel('Score', { exact: true });
      const submit = published.getByRole('button', { name: 'Submit score' });
      const status = published.getByLabel('Submission status');
      const best = published.getByLabel('Personal best');
      const resume = page.getByRole('dialog', { name: 'Paused' }).getByRole('button', { name: 'Resume' });
      const run = { durationMs: 2000, difficulty: 'fixture' };
      const publishedScores = [
        { value: 300, run },
        { value: 500, run },
      ];
      await test.step('store a score and reload it during game mount', async () => {
        await expect(submit).toBeEnabled({ timeout: 60_000 });
        await input.fill('300');
        await submit.click();
        await expect(status).toHaveText('accepted');
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(best).toHaveText('300', { timeout: 30_000 });
      });
      await test.step('queue an offline score and drain it on reconnect', async () => {
        await resume.click();
        await submit.click({ trial: true });
        await context.setOffline(true);
        await input.fill('500');
        await submit.click();
        await expect(status).toHaveText('pending');
        expect(storedScores()).toEqual(publishedScores.slice(0, 1));
        await context.setOffline(false);
        await expect.poll(storedScores).toEqual(publishedScores);
        await page.reload({ waitUntil: 'domcontentloaded' });
        await expect(best).toHaveText('500', { timeout: 30_000 });
      });
      await test.step('keep a test run out of the published scoreboard', async () => {
        await page.goto(`${playUrl}?test=1`, { waitUntil: 'domcontentloaded' });
        const local = frame.locator('body[data-score-host="local"]');
        const localSubmit = local.getByRole('button', { name: 'Submit score' });
        await expect(localSubmit).toBeEnabled({ timeout: 30_000 });
        await resume.click();
        await local.getByLabel('Score', { exact: true }).fill('800');
        await localSubmit.click();
        await expect(local.getByLabel('Submission status')).toHaveText('test');
        expect(storedScores()).toEqual(publishedScores);
      });
    } finally {
      await context.close();
    }
  } finally {
    if (web && web.exitCode === null && web.signalCode === null) {
      const closed = new Promise<void>((done) => web!.once('close', () => done()));
      web.kill();
      await closed;
    }
    await host?.close();
    await api?.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a score stays personal until the game owner approves it', async ({ page, request }) => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-score-review-'));
  const api = await startLocalApi(root);
  let web: ChildProcess | undefined;
  try {
    const { gameId, buildId } = scoreFixtureBuild;
    const artifactPath = join(api.deps.config.gamesRoot, gameId, buildId);
    mkdirSync(artifactPath, { recursive: true });
    writeFileSync(join(artifactPath, '.complete'), '');
    copyFileSync(new URL('./fixtures/score-game/manifest.json', import.meta.url), join(artifactPath, 'manifest.json'));
    registerScoreFixture(api.deps, api.userId, artifactPath);

    const player = {
      kind: 'user',
      userId: 'u_score_player',
      displayName: 'Sam',
      platformRole: 'none',
      capability: 'creator',
      email: 'player@example.test',
    } as const;
    installUsers(api.deps, [
      { ...player, userId: api.userId, displayName: 'Owner', email: 'creator@example.test' },
      player,
    ]);
    const scores = `${api.origin}/api/v1/games/${gameId}/scores`;
    const headers = asUser(player.userId);
    const id = 'web_01KACM00000000000000000001';

    async function list(scope: 'mine' | 'household', userId: string) {
      const response = await request.get(`${scores}?board=high&scope=${scope}`, { headers: asUser(userId) });
      await expect(response).toBeOK();
      return (await response.json()).entries;
    }

    const baseline = await request.post(scores, {
      headers,
      data: { id: 'web_01KACM00000000000000000000', board: 'high', value: 100, buildId },
    });
    await expect(baseline).toBeOK();
    const submit = await request.post(scores, {
      headers,
      data: { id, board: 'high', value: 12_500, buildId },
    });
    await expect(submit).toBeOK();
    expect(await submit.json()).toMatchObject({ id, status: 'flagged' });
    expect(await list('mine', player.userId)).toMatchObject([{ value: 12_500, flagged: true }, { value: 100 }]);
    expect(await list('household', api.userId)).toMatchObject([{ value: 100 }]);
    expect((await request.get(`${scores}/review`, { headers })).status()).toBe(403);

    web = await startWeb(api.origin);
    await page.setExtraHTTPHeaders(asUser(api.userId));
    await page.route('**/auth/get-session*', (route) =>
      route.fulfill({
        json: {
          user: { id: api.userId, name: 'Owner', email: 'creator@example.test' },
          session: {
            id: 's-score-review',
            userId: api.userId,
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          },
        },
      }),
    );
    await page.route('**/api/v1/notifications/stream', (route) => route.fulfill({ status: 204 }));
    await page.goto(`${webOrigin}/all?spotlight=${gameId}`, { waitUntil: 'domcontentloaded' });
    await page.getByRole('button', { name: 'Score Fixture settings' }).click();
    await page.getByText('Review scores', { exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Review scores' })).toBeVisible();
    const approve = page.getByRole('button', { name: /approve.*Sam/i });
    await expect(approve).toBeVisible();
    await approve.click();
    await expect(approve).toHaveCount(0);
    expect(await list('household', api.userId)).toMatchObject([
      { player: 'Sam', value: 12_500, rank: 1 },
      { value: 100, rank: 2 },
    ]);
  } finally {
    if (web && web.exitCode === null && web.signalCode === null) {
      const closed = new Promise<void>((done) => web!.once('close', () => done()));
      web.kill();
      await closed;
    }
    await api.close();
    rmSync(root, { recursive: true, force: true });
  }
});

async function startWeb(apiOrigin: string): Promise<ChildProcess> {
  const child = spawn(
    execPath,
    [
      resolve('node_modules/vite/bin/vite.js'),
      'preview',
      '--config',
      'system.vite.config.ts',
      '--host',
      '127.0.0.1',
      '--port',
      '43179',
      '--strictPort',
    ],
    { cwd: process.cwd(), env: { ...env, OGM_API_PORT: new URL(apiOrigin).port }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  try {
    let output = '';
    let failure: Error | undefined;
    child.once('error', (error) => {
      failure = error;
    });
    child.once('exit', (code) => {
      failure = new Error(`web server exited (${code})`);
    });
    const onOutput = (chunk: Buffer) => {
      output += chunk.toString();
    };
    child.stdout!.on('data', onOutput);
    child.stderr!.on('data', onOutput);
    try {
      await expect
        .poll(
          async () => {
            if (failure) throw failure;
            try {
              return (await fetch(webOrigin)).ok;
            } catch {
              return false;
            }
          },
          { timeout: 120_000, message: 'web server did not start' },
        )
        .toBe(true);
    } catch (error) {
      throw new Error(`web server did not start: ${output.slice(-1000)}`, { cause: error });
    }
    return child;
  } catch (error) {
    child.kill();
    throw error;
  }
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 844, height: 390 },
]) {
  test(`real local API and web admit New Game at ${viewport.width}x${viewport.height}`, async ({ browser }) => {
    const root = mkdtempSync(join(tmpdir(), 'ogm-local-stack-'));
    let instance: ReturnType<typeof createLocalInstance> | undefined;
    let api: Awaited<ReturnType<typeof startLocalApi>> | undefined;
    let web: ChildProcess | undefined;
    try {
      instance = createLocalInstance();
      let draftId = '';
      const delivered: string[] = [];
      const scopeMessage = 'A small forest game with a helpful owl.';
      const agreed = JSON.parse(
        readFileSync(new URL('../../../packages/contracts/fixtures/scope/agreed.json', import.meta.url), 'utf8'),
      ) as Record<string, unknown>;
      api = await startLocalApi(root, {
        repoProvisioner: localProvisioner(instance.checkout, instance.bare),
        aiurClientFor: () => ({
          async message(ticket, text) {
            if (ticket !== '42') throw new Error('unexpected scope ticket');
            delivered.push(text);
            return { request_id: 'system-test' };
          },
          async progress() {
            throw new Error('unexpected progress request');
          },
          async decisions() {
            throw new Error('unexpected decisions request');
          },
          async decision() {
            throw new Error('unexpected decision request');
          },
          async decide() {
            throw new Error('unexpected decide request');
          },
        }),
        draftScopeAssistant: {
          async create(input) {
            draftId = input.draftId;
            return { repo: 'instance/games', ticket: '42' };
          },
          async close() {},
          async transcript() {
            const hasMessage = delivered.includes(scopeMessage);
            return [
              {
                body: hasMessage
                  ? `Agreed.\n\`\`\`ogm-scope\n${JSON.stringify({ ...agreed, session_id: draftId })}\n\`\`\``
                  : 'Tell me about the game.',
                turn_id: hasMessage ? 'agreed' : 'initial',
              },
            ];
          },
        },
      });
      web = await startWeb(api.origin);
      const context = await browser.newContext({
        viewport,
        hasTouch: true,
        reducedMotion: 'reduce',
        serviceWorkers: 'block',
        extraHTTPHeaders: { 'x-test-user': api.userId },
      });
      let releaseDraft = () => {};
      try {
        const page = await context.newPage();
        await installAuthRoutes(page, { signedIn: true });
        const catalog = page.waitForResponse(
          (response) => new URL(response.url()).pathname === '/api/catalog/style-families',
        );
        await page.goto(`${webOrigin}/new`, { waitUntil: 'domcontentloaded' });
        expect((await catalog).status()).toBe(200);
        const tap = async (name: string) => {
          const button = page.getByRole('button', { name, exact: true });
          await expect(button).toBeVisible({ timeout: 90_000 });
          await button.scrollIntoViewIfNeeded();
          await button.tap();
        };
        await tap('Adventure');
        await tap('Next');
        await tap('Cozy');
        await tap('Next');
        await tap('Pixel art');
        await tap('SmallScaleInt');
        await tap('Select SmallScaleInt');
        await tap('Next');
        await expect(page.getByRole('heading', { name: 'Camera' })).toHaveCount(0);
        await expect(page.getByRole('heading', { name: 'World' })).toBeVisible();
        await tap('Fantasy');
        await tap('Next');
        await tap('Solo');
        await tap('Next');
        await expect(page.getByRole('heading', { name: 'Assets' })).toBeVisible();
        await tap('Skip');
        await expect(page.getByRole('heading', { name: 'Start with' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Skip', exact: true })).toBeEnabled({ timeout: 90_000 });
        await tap('Skip');
        await expect(page.getByRole('heading', { name: 'Fonts' })).toBeVisible();
        await tap('Skip');
        await expect(page.getByRole('heading', { name: 'Sound' })).toBeVisible();
        const draftCanOpen = new Promise<void>((resolve) => {
          releaseDraft = resolve;
        });
        await page.route('**/api/v1/game-drafts', async (route) => {
          if (route.request().method() === 'POST') await draftCanOpen;
          await route.continue();
        });
        await tap(viewport.width > viewport.height ? 'Next' : 'Skip');
        const message = page.getByRole('textbox', { name: 'Message the builder' });
        await expect(message).toBeVisible({ timeout: 90_000 });
        await message.fill(scopeMessage);
        await expect(page.getByText('Connecting…', { exact: true })).toBeVisible();
        releaseDraft();
        await expect(page.getByText('Connecting…', { exact: true })).toHaveCount(0, { timeout: 90_000 });
        await expect(message).toHaveValue(scopeMessage);
        const [sent] = await Promise.all([
          page.waitForResponse(
            (response) => response.url().includes('/chat') && response.request().method() === 'POST',
            { timeout: 90_000 },
          ),
          tap('Send'),
        ]);
        expect(sent.status()).toBe(201);
        await expect(page.getByText(scopeMessage)).toBeVisible();
        await expect.poll(() => delivered).toContain(scopeMessage);
        await expect(page.getByRole('button', { name: 'Finish', exact: true })).toBeEnabled({ timeout: 90_000 });
        const admission = page.waitForResponse(
          (response) => new URL(response.url()).pathname === '/api/v1/jobs' && response.request().method() === 'POST',
        );
        await tap('Finish');
        const admitted = await admission;
        expect(admitted.status()).toBe(202);
        const { jobId } = (await admitted.json()) as { jobId: string };
        const job = api.deps.sqlite.prepare('SELECT game_id, kind FROM jobs WHERE id = ?').get(jobId) as {
          game_id: string;
          kind: string;
        };
        expect(job.kind).toBe('new_game');
        const game = api.deps.sqlite.prepare('SELECT slug FROM games WHERE id = ?').get(job.game_id) as {
          slug: string;
        };
        expect(
          execFileSync('git', ['--git-dir', instance.bare, 'show', `main:games/${game.slug}/package.json`], {
            encoding: 'utf8',
          }),
        ).toContain('name');
        // The template starter is the creator's first playable build, before any agent build lands.
        const starter = api.deps.sqlite
          .prepare(
            `SELECT b.id AS id FROM builds b JOIN branches r ON r.latest_build_id = b.id
             WHERE b.game_id = ? AND b.status = 'tested' AND b.artifact = 'present'`,
          )
          .get(job.game_id) as { id: string } | undefined;
        expect(starter).toBeDefined();
        const host = await startLocalGamesHost(api.deps.config.gamesRoot, webOrigin);
        try {
          // The built app frames its configured games origin; serve that origin from the local games host.
          await context.route(
            (url) => url.origin !== webOrigin && url.origin !== api!.origin && url.hostname === '127.0.0.1',
            async (route) => {
              const url = new URL(route.request().url());
              const response = await route.fetch({ url: `${host.origin}${url.pathname}${url.search}` });
              await route.fulfill({ response });
            },
          );
          // Grants need a Better Auth session, which this header-authenticated stack lacks (covered by
          // artifact-access.test.ts); the local games host accepts any well-formed grant.
          await page.route('**/api/v1/artifacts/grant', (route) => route.fulfill({ json: { grant: 'g'.repeat(43) } }));
          const errors: string[] = [];
          page.on('pageerror', (error) => errors.push(error.message));
          await page.goto(`${webOrigin}/g/${job.game_id}`, { waitUntil: 'domcontentloaded' });
          await expect(page.frameLocator('iframe').first().locator('canvas')).toBeVisible({ timeout: 90_000 });
          await page.screenshot({ path: test.info().outputPath(`starter-${viewport.width}x${viewport.height}.png`) });
          expect(errors).toEqual([]);
        } finally {
          await host.close();
        }
      } finally {
        releaseDraft();
        await context.close();
      }
    } finally {
      if (web && web.exitCode === null && web.signalCode === null) {
        const closed = new Promise<void>((done) => web!.once('close', () => done()));
        web.kill();
        await closed;
      }
      try {
        await api?.close();
      } finally {
        try {
          instance?.cleanup();
        } finally {
          rmSync(root, { recursive: true, force: true });
        }
      }
    }
    expect(existsSync(root)).toBe(false);
    expect(instance && existsSync(instance.root)).toBe(false);
  });
}

test('Activity API isolates creator, administrator and player visibility', async ({ request }) => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-activity-system-'));
  const api = await startLocalApi(root);
  try {
    const { installUsers } = await import('../../../services/api/test/helpers');
    const creator = api.userId;
    const other = 'u_activity_other';
    const player = 'u_activity_player';
    const admin = 'u_activity_admin';
    const game = 'g_activity_system';
    const at = '2026-11-01T00:00:00.000Z';
    installUsers(api.deps, [
      {
        kind: 'user',
        userId: other,
        platformRole: 'none',
        capability: 'creator',
        email: 'other@example.test',
      },
      {
        kind: 'user',
        userId: player,
        platformRole: 'none',
        capability: 'player',
        email: 'player@example.test',
      },
      {
        kind: 'user',
        userId: admin,
        platformRole: 'admin',
        capability: 'creator',
        email: 'admin@example.test',
      },
    ]);
    api.deps.sqlite
      .prepare(
        'INSERT INTO games (id, owner_id, title, slug, visibility, repo_visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(game, creator, 'Activity game', 'activity-game', 'private', 'private', at);
    const secondGame = 'g_activity_other';
    api.deps.sqlite
      .prepare('INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)')
      .run(other, 'Other creator', 'other@example.test');
    api.deps.sqlite
      .prepare(
        'INSERT INTO games (id, owner_id, title, slug, visibility, repo_visibility, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(secondGame, other, 'Other game', 'other-game', 'private', 'private', at);
    api.deps.sqlite
      .prepare("UPDATE games SET github_owner = 'fixture', github_repo = 'games' WHERE id IN (?, ?)")
      .run(game, secondGame);
    api.deps.registry.trackerTickets = async () => ({
      stale: false,
      tickets: [
        {
          ticket: '41',
          title: 'First ticket',
          labels: ['game:activity-game', 'agent:todo'],
          closedAt: null,
          updatedAt: at,
          outcome: 'Closed',
          url: 'https://example.test/41',
        },
        {
          ticket: '42',
          title: 'Second ticket',
          labels: ['game:other-game', 'agent:todo'],
          closedAt: null,
          updatedAt: at,
          outcome: 'Closed',
          url: 'https://example.test/42',
        },
      ],
    });

    api.deps.sqlite
      .prepare(
        'INSERT INTO review_rounds (id, game_id, track, phase, category, round, ticket, sha, media, posted_at, verdict, verdict_at, verdict_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('activity-round', game, 'art', 'mock', 'art', 1, '42', 'a'.repeat(40), '[]', at, 'approved', at, 'preview');
    const artifactUrl = `${api.origin}/api/v1/games/${game}/review-rounds?activity=1&includeGameplay=1`;
    const history = await request.get(artifactUrl, { headers: { 'x-test-user': creator } });
    expect(history.status()).toBe(200);
    expect(await history.json()).toMatchObject({ rounds: [{ id: 'activity-round', ticket: '42' }] });
    const readWorkers = (gameId: string, userId: string) =>
      request.get(`${api.origin}/api/v1/games/${gameId}/workers?activity=1`, { headers: { 'x-test-user': userId } });
    const ownerFeed = await readWorkers(game, creator);
    expect(ownerFeed.status()).toBe(200);
    expect(await ownerFeed.json()).toMatchObject({ workers: [{ ticket: '41' }] });
    const otherFeed = await readWorkers(secondGame, other);
    expect(otherFeed.status()).toBe(200);
    expect(await otherFeed.json()).toMatchObject({ workers: [{ ticket: '42' }] });
    const adminFirst = await readWorkers(game, admin);
    const adminSecond = await readWorkers(secondGame, admin);
    expect(await adminFirst.json()).toMatchObject({ workers: [{ ticket: '41' }] });
    expect(await adminSecond.json()).toMatchObject({ workers: [{ ticket: '42' }] });
    expect((await readWorkers(game, other)).status()).toBeGreaterThanOrEqual(400);
    expect((await readWorkers(game, player)).status()).toBeGreaterThanOrEqual(400);
  } finally {
    await api.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('review choice and note reach the worker and open its conversation', async ({ browser }) => {
  const root = mkdtempSync(join(tmpdir(), 'ogm-review-handoff-'));
  let api: Awaited<ReturnType<typeof startLocalApi>> | undefined;
  let web: ChildProcess | undefined;
  try {
    api = await startLocalApi(root);
    const sent: string[] = [];
    const answer: unknown[] = [];
    const decision = {
      decision_id: 'd_review',
      version: 1,
      ticket: { identifier: '42' },
      kind: 'command',
      audience: 'creator',
      authority: 'human_required',
      blocking: true,
      reversibility: 'reversible',
      question: 'Which design?',
      options: [
        {
          id: 'a',
          label: 'Blue',
          media: [{ kind: 'image', width: 8, height: 8, locator: { kind: 'attachment', attachment_id: 'med_a' } }],
        },
        {
          id: 'b',
          label: 'Red',
          media: [{ kind: 'image', width: 8, height: 8, locator: { kind: 'attachment', attachment_id: 'med_b' } }],
        },
      ],
      context: { short_summary: 'Choose design' },
      answer: null,
      active_answer: null,
      created_at: '2026-11-04T12:00:00.000Z',
      decision_status: 'open',
    };
    const client = {
      decisions: async () => [decision],
      decision: async () => decision,
      // Option pictures live on the aiur host; the API copies them into its blob store (an outside URL would be copied
      // from the network, which this stack never reaches).
      decisionMedia: async () => ({ mime: 'image/png', body: new Response(new Uint8Array([1, 2, 3])).body! }),
      state: async () => ({
        running: [],
        retrying: [],
        idle: [{ issue_identifier: '42', state: 'agent:human-review', title: 'Choose design' }],
      }),
      issue: async () => ({ status: sent.length ? 'running' : 'idle' }),
      progress: async () => ({ events: sent.length ? [{ label: 'Working' }] : [] }),
      ticketTranscript: async () => ({
        events: sent.length ? [{ role: 'assistant', body: 'I will adjust it.' }] : [],
        nextCursor: null,
      }),
      answerAsCreator: async (_id: string, body: unknown) => {
        answer.push(body);
      },
      rework: async (_id: string, reason: string) => {
        sent.push(reason);
      },
    };
    const deps = api.deps;
    deps.config.coreRepo = { owner: 'instance', name: 'core' };
    deps.registry.coreAiurClient = client as unknown as NonNullable<typeof deps.registry.coreAiurClient>;
    deps.registry.trackerTickets = async (_repo, state) => ({
      stale: false,
      tickets:
        state === 'open'
          ? [
              {
                ticket: '42',
                title: 'Choose design',
                labels: ['agent:human-review'],
                closedAt: null,
                updatedAt: '2026-11-04T12:00:00Z',
                outcome: 'Open',
                url: 'https://example.test/42',
              },
            ]
          : [],
    });
    deps.registry.reviewLabels = async () => ['agent:human-review'];
    deps.registry.reviewHold = async () => false;
    web = await startWeb(api.origin);
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      reducedMotion: 'reduce',
      serviceWorkers: 'block',
      extraHTTPHeaders: { 'x-test-user': api.userId },
    });
    try {
      const page = await context.newPage();
      await installAuthRoutes(page, { signedIn: true });
      await page.route('**/auth/get-session', (route) =>
        route.fulfill({
          json: {
            user: { id: api!.userId, name: 'Creator', email: 'creator@example.test' },
            session: { id: 'session', userId: api!.userId, expiresAt: new Date(Date.now() + 86400000).toISOString() },
          },
        }),
      );
      await page.route('**/api/v1/me', (route) =>
        route.fulfill({ json: { user: { id: api!.userId }, platformRole: 'none', capability: 'creator' } }),
      );
      await page.goto(`${webOrigin}/all`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await page.getByRole('button', { name: /Tasks, 1 open/ }).click();
      await page.getByRole('button', { name: /^Which design\?/ }).click();
      await page.getByRole('button', { name: 'Pick A: Blue' }).click();
      await page.getByRole('dialog', { name: 'Pick A: Blue' }).getByRole('textbox').fill('More contrast');
      await page.getByRole('button', { name: 'Send choice' }).click();
      await expect.poll(() => sent.length).toBe(1);
      expect(sent[0]).toContain('More contrast');
      expect(answer).toHaveLength(1);
      const conversation = page.getByRole('dialog', { name: 'Choose design' });
      await expect(conversation.getByText('More contrast', { exact: false })).toBeVisible({ timeout: 30_000 });
      await expect(conversation.getByRole('status')).toHaveText('Working');
      await expect(conversation.getByText('I will adjust it.')).toBeVisible();
    } finally {
      await context.close();
    }
  } finally {
    web?.kill();
    await api?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
