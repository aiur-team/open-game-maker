import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

import type { GameCommand } from '@ogm/contracts';
import { schema } from '@ogm/db';
import { describe, expect, it } from 'vitest';

import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { inboxLines } from './executor-thread-ogm-fixture.js';
import { asUser } from './helpers.js';
import { BUILD_HASH, crash, ids, reportsApp } from './reports-helpers.js';

const TEXT = 'Pat fell through the floor\nat the second door';

// #3960: while aiur is off no worker runs a repair job. With an inbox, an approved report goes to the Executor instead.
async function setup() {
  const { app, deps, post } = await reportsApp();
  const inbox = join(testTempDir('ogm-3960-'), 'executor/inbox.txt');
  mkdirSync(dirname(inbox));
  Object.assign(deps.config, { aiurEnabled: false, executorInbox: inbox });
  const file = async (body: unknown = { gameId: ids.game, buildHash: BUILD_HASH, text: TEXT }) =>
    ((await (await post(body)).json()) as { reportId: string }).reportId;
  const answer = (reportId: string, option_id = 'approve') =>
    app.request(`/api/v1/games/${ids.game}/commands/report:${reportId}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...asUser(ids.owner) },
      body: JSON.stringify({ version: 1, option_id }),
    });
  const cards = async () => {
    const response = await app.request(`/api/v1/games/${ids.game}/commands`, { headers: asUser(ids.owner) });
    return ((await response.json()) as { commands: GameCommand[] }).commands.map((card) => card.decision_id);
  };
  const report = () => deps.db.select().from(schema.reports).get()!;
  const jobs = () => deps.db.select().from(schema.jobs).all();
  return { deps, inbox, file, answer, cards, report, jobs };
}

const lineFor = (reportId: string) =>
  expect.stringMatching(
    new RegExp(`^\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\dZ report ${reportId} game ${ids.game} approved$`),
  );

describe('an approved report with an Executor inbox', () => {
  it('adds one line with the report and the game, and starts no job', async () => {
    const { inbox, file, answer, cards, report, jobs } = await setup();
    const reportId = await file();
    expect(inboxLines(inbox)).toEqual([]);

    const response = await answer(reportId);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: 'answered',
      decision_id: `report:${reportId}`,
      option_id: 'approve',
    });
    expect(inboxLines(inbox)).toEqual([lineFor(reportId)]);
    expect(report()).toMatchObject({ approval: 'approved', jobId: null });
    expect(jobs()).toEqual([]);
    expect(await cards()).toEqual([]);
  });

  it('sends a crash the same way', async () => {
    const { inbox, file, answer, report, jobs } = await setup();
    const reportId = await file(crash());
    expect((await answer(reportId)).status).toBe(200);
    expect(inboxLines(inbox)).toEqual([lineFor(reportId)]);
    expect(report()).toMatchObject({ approval: 'approved', jobId: null });
    expect(jobs()).toEqual([]);
  });

  it('adds one line when two approvals come at once, and none for a later one', async () => {
    const { inbox, file, answer } = await setup();
    const reportId = await file();
    const both = await Promise.all([answer(reportId), answer(reportId)]);
    expect(both.map((response) => response.status).sort()).toEqual([200, 409]);
    expect((await answer(reportId)).status).toBe(409);
    expect(inboxLines(inbox)).toEqual([lineFor(reportId)]);
  });

  it('adds none for Archive', async () => {
    const { inbox, file, answer, report } = await setup();
    expect((await answer(await file(), 'archive')).status).toBe(200);
    expect(report().approval).toBe('archived');
    expect(inboxLines(inbox)).toEqual([]);
  });

  it('keeps the card and says so when the line cannot be written', async () => {
    const { deps, inbox, file, answer, cards, jobs } = await setup();
    const reportId = await file();
    deps.config.executorInbox = join(dirname(inbox), 'missing/inbox.txt');
    // Had the approval been committed by then, a stop right here would lose the report.
    const uncommitted: boolean[] = [];
    deps.log = ({ event }) => {
      if (event === 'executor_inbox_failed') uncommitted.push(deps.sqlite.inTransaction);
    };

    const refused = await answer(reportId);
    expect(refused.status).toBe(503);
    expect(await refused.json()).toEqual({ error: 'executor_inbox_unavailable' });
    expect(uncommitted).toEqual([true]);
    expect(await cards()).toEqual([`report:${reportId}`]);
    expect(jobs()).toEqual([]);

    deps.config.executorInbox = inbox;
    expect((await answer(reportId)).status).toBe(200);
    expect(inboxLines(inbox)).toEqual([lineFor(reportId)]);
  });

  it('writes nothing when the database refuses the approval', async () => {
    const { deps, inbox, file, answer, cards } = await setup();
    const reportId = await file();
    deps.sqlite.exec(
      `CREATE TRIGGER fault BEFORE UPDATE OF approval ON reports BEGIN SELECT RAISE(ABORT, 'refused'); END`,
    );
    expect((await answer(reportId)).status).toBe(500);
    expect(inboxLines(inbox)).toEqual([]);
    expect(await cards()).toEqual([`report:${reportId}`]);
  });

  it('keeps the card when the commit fails after the line, so approving again sends it a second time', async () => {
    const { deps, inbox, file, answer, cards, report } = await setup();
    const reportId = await file();
    // A deferred foreign key is checked at the commit, after the line is written.
    deps.sqlite.exec(`
      CREATE TABLE late (report_id TEXT REFERENCES reports(id) DEFERRABLE INITIALLY DEFERRED);
      CREATE TRIGGER fault AFTER UPDATE OF approval ON reports BEGIN INSERT INTO late VALUES ('none'); END;
    `);
    expect((await answer(reportId)).status).toBe(500);
    expect(inboxLines(inbox)).toEqual([lineFor(reportId)]);
    expect(await cards()).toEqual([`report:${reportId}`]);

    deps.sqlite.exec('DROP TRIGGER fault');
    expect((await answer(reportId)).status).toBe(200);
    expect(inboxLines(inbox)).toEqual([lineFor(reportId), lineFor(reportId)]);
    expect(report().approval).toBe('approved');
  });
});
