import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { MIGRATIONS_DIR, migrate } from '../src/migrate.js';
import { openDb } from '../src/open.js';
import { expectedMigrations } from './migration-fixtures.js';

const MIGRATION = expectedMigrations.find((name) => name.endsWith('_job_backend.sql'))!;
const RESERVED = 4_000;
const DAY = '2026-12-18';

type Seed = {
  state: string;
  ticket?: number;
  event?: string;
  terminalAt?: string;
  releasedAt?: string;
  // What the job row says was used, and the usage and release rows already in the ledger.
  used?: number;
  ledger?: [kind: string, amount: number, day?: string][];
  after: { backend: string | null; releasedAt: string | null; released?: number };
};

// Every kind of job main can have left behind. A ticket the work runner filed or queued has that event; aiur's has none.
const jobs: Record<string, Seed> = {
  runnerDone: {
    state: 'done',
    ticket: 1,
    event: 'ticket.queued',
    terminalAt: 'ended',
    after: { backend: 'github', releasedAt: 'ended', released: RESERVED },
  },
  runnerCancelled: {
    state: 'cancelled',
    ticket: 2,
    event: 'ticket.filed',
    after: { backend: 'github', releasedAt: 'updated', released: RESERVED },
  },
  // What was used stays charged, and what was released before is not released again.
  runnerCharged: {
    state: 'failed',
    ticket: 3,
    event: 'ticket.queued',
    ledger: [
      ['usage', 1_000],
      ['release', 500],
    ],
    after: { backend: 'github', releasedAt: 'updated', released: 2_500 },
  },
  runnerChargedLater: {
    state: 'done',
    ticket: 4,
    event: 'ticket.queued',
    used: 1_000,
    ledger: [['usage', 1_000, '2026-12-19']],
    after: { backend: 'github', releasedAt: 'updated', released: RESERVED },
  },
  runnerOverspent: {
    state: 'done',
    ticket: 5,
    event: 'ticket.queued',
    used: 9_000,
    after: { backend: 'github', releasedAt: 'updated' },
  },
  runnerSettled: {
    state: 'done',
    ticket: 6,
    event: 'ticket.queued',
    releasedAt: 'earlier',
    ledger: [['release', RESERVED]],
    after: { backend: 'github', releasedAt: 'earlier' },
  },
  runnerLive: {
    state: 'running',
    ticket: 7,
    event: 'ticket.queued',
    after: { backend: 'github', releasedAt: null },
  },
  aiurDone: { state: 'done', ticket: 8, after: { backend: 'aiur', releasedAt: null } },
  // Reading a ticket's progress also leaves an event, and that says nothing about who runs it.
  aiurRead: {
    state: 'cancelled',
    ticket: 9,
    event: 'ticket.started',
    after: { backend: 'aiur', releasedAt: null },
  },
  aiurLive: { state: 'filed', ticket: 10, after: { backend: 'aiur', releasedAt: null } },
  unfiledFailed: { state: 'failed', after: { backend: null, releasedAt: 'updated', released: RESERVED } },
  unfiledQueued: { state: 'queued', after: { backend: null, releasedAt: null } },
};

function seed(sqlite: ReturnType<typeof openDb>['sqlite']) {
  sqlite.exec(`INSERT INTO games (id, owner_id, title, visibility, repo_visibility, created_at)
    VALUES ('game', 'owner', 'Game', 'private', 'private', 't')`);
  const job =
    sqlite.prepare(`INSERT INTO jobs (id, game_id, branch_id, creator_id, kind, complexity, state, start, slot,
    plan, reservation, hard_cap_micro_usd, usage_micro_usd, aiur_repo, aiur_issue_number, created_at, updated_at,
    terminal_at, released_at) VALUES (?, 'game', 'main', 'owner', 'feature', 1, ?, 'now', 'edit', '{}', '{}', ?, ?, ?, ?,
    't', 'updated', ?, ?)`);
  const event = sqlite.prepare("INSERT INTO work_events (repo, issue, kind, at) VALUES ('owner/repo', ?, ?, 't')");
  const entry = sqlite.prepare(`INSERT INTO budget_ledger (id, user_id, job_id, kind, amount_micro_usd, at, day_key)
    VALUES (?, 'owner', ?, ?, ?, 't', ?)`);
  for (const [id, row] of Object.entries(jobs)) {
    const repo = row.ticket === undefined ? null : 'Owner/Repo';
    job.run(
      id,
      row.state,
      RESERVED,
      row.used ?? 0,
      repo,
      row.ticket ?? null,
      row.terminalAt ?? null,
      row.releasedAt ?? null,
    );
    if (row.event) event.run(row.ticket, row.event);
    entry.run(`reservation-${id}`, id, 'reservation', RESERVED, DAY);
    for (const [kind, amount, day = DAY] of row.ledger ?? []) entry.run(`${kind}-${id}`, id, kind, amount, day);
  }
}

it('stores who ran each job already filed, and settles once the ended jobs aiur did not run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-job-backend-'));
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith('.sql') && name < MIGRATION))
    copyFileSync(join(MIGRATIONS_DIR, file), join(dir, file));
  const { sqlite } = openDb(':memory:');
  try {
    migrate({ sqlite, dir });
    seed(sqlite);
    const ledger = () => sqlite.prepare('SELECT * FROM budget_ledger ORDER BY rowid').all();
    const before = ledger();
    expect(migrate({ sqlite }).applied).toEqual(expectedMigrations.slice(expectedMigrations.indexOf(MIGRATION)));

    const stored = sqlite.prepare('SELECT id, backend, released_at AS releasedAt FROM jobs').all();
    const added = ledger().slice(before.length);
    expect(stored).toHaveLength(Object.keys(jobs).length);
    expect(stored).toEqual(
      expect.arrayContaining(
        Object.entries(jobs).map(([id, { after }]) => ({ id, backend: after.backend, releasedAt: after.releasedAt })),
      ),
    );
    const settled = Object.entries(jobs).filter(([, { after }]) => after.released !== undefined);
    expect(added).toHaveLength(settled.length);
    expect(added).toEqual(
      expect.arrayContaining(
        settled.map(([id, { after }]) => ({
          id: expect.stringMatching(/^l_[0-9a-f]{32}$/),
          user_id: 'owner',
          job_id: id,
          kind: 'release',
          amount_micro_usd: after.released,
          aiur_run_id: null,
          note: null,
          at: after.releasedAt,
          day_key: DAY,
        })),
      ),
    );
    expect(ledger().slice(0, before.length)).toEqual(before);

    const after = ledger();
    expect(migrate({ sqlite }).applied).toEqual([]);
    expect(ledger()).toEqual(after);
    expect(sqlite.pragma('foreign_key_check')).toEqual([]);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
