import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

import { migrate, openDb, schema } from '@ogm/db';
import { describe, expect, it, onTestFinished } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { studioOnlyEnvNames } from '../src/app/role-env.js';
import type { ApiRole } from '../src/app/roles.js';
import { ALLOW_LIST_SEEDED_KEY } from '../src/auth/allow-list.js';
import { makeApiEnv } from './env-fixture.js';

// Every background loop a studio boot starts, in order. Prod starts none: its database is a copy of the studio's, so a
// studio worker there would act on real queued jobs (#3336). A new loop fails here until its role is decided: start it
// in studio-workers.ts (or in a studio-only context's setup) and list it, or prove that a player route needs it.
const studioLoops = [
  'api/catalog/routes', // style-family warm-up
  'api/worker-progress/closed-tickets',
  'api/previews/relay',
  'api/analytics/retention',
  'builder/intake/file-job',
  'api/jobs/work-poller',
  'api/jobs/work-dispatch', // review verdicts
  'api/jobs/work-dispatch', // dismissed review cards
  'api/game-drafts/cleanup',
  'api/jobs/scheduler',
  'api/jobs/planner-terminals',
  'api/budget/estimate',
  'api/builds/app-check-queue',
  'api/builds/publish', // build sweep
  'api/editor-commits/worker',
  'api/games/repository-watch',
  'api/review-rounds/task-retirement',
  'api/input-checks/start',
  'api/published-design/store',
  'api/promotions/cards',
  'api/promotions/listing',
  'api/promotions/players',
  'api/notify/handover',
  'api/voice/briefing-push',
  // Started by the setup of route contexts that roles.ts mounts in studio only.
  'api/build-chat/progress-poller',
  'api/build-chat/outbox-relay',
  'api/creator-promotions/routes',
  'api/design-decisions/defaults',
  'api/job-commands/poller',
  // Started once the routes' setup has registered the mail sender and the notification runtime.
  'api/reports/qa-outbox',
  'api/app/studio-workers', // resource-threshold mail
  'api/costs/schedule', // provider bills
  'api/review-rounds/ready-notifications', // reviews ready
  'api/review-rounds/ready-notifications', // first playable builds
  'api/app/studio-workers', // energy reminders
  'api/external-games/watch',
  ...Array.from({ length: 4 }, () => 'builder/events/index'), // aiur feed
  'api/budget/aiur-usage',
  'api/review-rounds/delivery-timer',
  'api/app/aiur-loops', // Executor notify
  'api/decision-waits/poller',
];

/** A database as the cutover leaves it in prod: one the studio has run on, with a job still queued. */
function studioDatabase() {
  const dir = testTempDir('ogm-role-workers-');
  const path = join(dir, 'ogm.sqlite3');
  const at = '2026-12-01T00:00:00.000Z';
  const { sqlite, db } = openDb(path);
  migrate({ sqlite });
  db.insert(schema.appMeta).values({ key: ALLOW_LIST_SEEDED_KEY, value: at }).run();
  db.insert(schema.games)
    .values({
      id: 'g_1',
      ownerId: 'u_1',
      title: 'Game',
      slug: 'game',
      visibility: 'private',
      repoVisibility: 'private',
      createdAt: at,
    })
    .run();
  db.insert(schema.jobs)
    .values({
      id: 'j_1',
      gameId: 'g_1',
      branchId: 'main',
      creatorId: 'u_1',
      kind: 'repair',
      complexity: 1,
      state: 'queued',
      start: 'now',
      slot: 'edit',
      plan: JSON.stringify({ title: 'Fix', summary: 'Fix it', scope: { included: [], excluded: [] }, tickets: [] }),
      reservation: '{"amountMicroUsd":500000,"sizeClass":"small","confidence":"low"}',
      hardCapMicroUsd: 500_000,
      createdAt: at,
      updatedAt: at,
    })
    .run();
  sqlite.close();
  const rows = (): Record<string, unknown[]> => {
    const { sqlite } = openDb(path);
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[];
    const all = tables.map((name) => [name, sqlite.prepare(`SELECT * FROM "${name}"`).all()]);
    sqlite.close();
    return Object.fromEntries(all);
  };
  return { dir, rows };
}

/** Two free loopback ports, held together so they differ. */
async function freePorts(): Promise<string[]> {
  const servers = [createServer(), createServer()].map((server) => server.listen(0, '127.0.0.1'));
  await Promise.all(servers.map((server) => once(server, 'listening')));
  return servers.map((server) => {
    const { port } = server.address() as AddressInfo;
    server.close();
    return String(port);
  });
}

// A prod env: the fixture minus every studio-only (NUC) setting.
const prodEnv = makeApiEnv({ OGM_API_ROLE: 'prod' });
for (const name of studioOnlyEnvNames) delete prodEnv[name];
Object.assign(prodEnv, {
  OGM_SESSION_SECRET: 'fixture-session-secret-0123456789012345',
  OGM_INSTANCE_REPO: 'example/ogm-games',
  OGM_VAPID_SUBJECT: 'ops@example.com',
});

type Line = { event?: string; loop?: string; request?: string };

/** Runs src/main.ts in its own process and home until it listens, reads /healthz, then stops it with SIGTERM. */
async function boot(role: ApiRole, dataDir: string) {
  const home = testTempDir('ogm-role-home-');
  const [port, publicPort] = await freePorts();
  const studioEnv = makeApiEnv({
    OGM_GAMES_ROOT: join(home, 'games'),
    OGM_BUILDER_WORKSPACES_ROOT: join(home, 'workspaces'),
    OGM_VOICE_HOST_INTERNAL_URL: 'http://127.0.0.1:9',
    OGM_VOICE_INTERNAL_SECRET: 'fixture-voice-internal-secret',
  });
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', '--import', './test/fixtures/boot-probe.ts', 'src/main.ts'],
    {
      cwd: join(import.meta.dirname, '..'),
      stdio: ['ignore', 'pipe', 'inherit'],
      env: {
        ...(role === 'studio' ? studioEnv : {}),
        ...prodEnv,
        OGM_API_ROLE: role,
        OGM_AIUR_ENABLED: 'true',
        OGM_API_PORT: port,
        OGM_PUBLIC_API_PORT: publicPort,
        OGM_DATA_DIR: dataDir,
        OGM_BLOB_ROOT: join(home, 'blobs'),
        OGM_VAPID_KEY_FILE: join(home, 'vapid.json'),
        HOME: home,
        NODE_NO_WARNINGS: '1',
      },
    },
  );
  onTestFinished(() => void child.kill('SIGKILL'));
  const exited = once(child, 'exit');
  const lines: Line[] = [];
  let health: { details?: unknown } = {};
  for await (const text of createInterface({ input: child.stdout })) {
    const line = JSON.parse(text) as Line;
    lines.push(line);
    if (line.event !== 'public_listening') continue;
    health = (await (await fetch(`http://127.0.0.1:${publicPort}/healthz`)).json()) as typeof health;
    child.kill('SIGTERM');
  }
  const booted = lines.slice(
    0,
    lines.findIndex(({ event }) => event === 'shutdown_started'),
  );
  return {
    loops: booted.flatMap(({ loop }) => loop ?? []),
    requests: booted.flatMap(({ request }) => request ?? []),
    errors: lines.filter(({ event }) => event && /fail|error|forced/u.test(event)),
    health: health.details,
    exitCode: (await exited)[0] as number | null,
  };
}

describe('background workers by role', () => {
  it('starts none in prod and leaves the copied studio rows alone', async () => {
    const { dir, rows } = studioDatabase();
    const copied = rows();
    expect(await boot('prod', dir)).toEqual({
      loops: [],
      errors: [],
      requests: [],
      health: {
        command_decisions: { ok: true, missing_supervisor_token_daemons: [] },
        // The copy's last reconcile is old and prod runs none, so this must not count as falling behind.
        review_rounds: { ok: true },
      },
      exitCode: 0,
    });
    expect(rows()).toEqual(copied);
  }, 60_000);

  it('starts every one in studio, where the scheduler takes the queued job', async () => {
    const { dir, rows } = studioDatabase();
    expect(await boot('studio', dir)).toMatchObject({ loops: studioLoops, errors: [], exitCode: 0 });
    expect(rows().jobs).toMatchObject([{ id: 'j_1', state: 'admitted' }]);
  }, 60_000);
});
