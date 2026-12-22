import { expect, it } from 'vitest';

import { INTERNAL_TOKEN, makeApp, makeDeps } from '../helpers.js';

const at = (clock: string) => `2026-12-17T${clock}.000Z`;

// The clock reads each stage from the table that already owns it, plus the live generations the event feed records;
// an hourly report that silently loses a stage would hide exactly the slow step it exists to find (#3311).
// One game with a conversation-filed ticket (#12), a superseded round (#14), a directly filed edit (#15), an old ticket
// outside the window and a feed-only ticket that is not a creator edit.
function seed(deps: ReturnType<typeof makeDeps>): void {
  const sql = deps.sqlite;
  sql.pragma('foreign_keys = OFF');
  sql
    .prepare(
      `INSERT INTO games (id, owner_id, title, slug, visibility, repo_visibility, created_at, github_owner, github_repo)
       VALUES ('g1', 'u1', 'Castle', 'castle', 'private', 'private', ?, 'Ex', 'Games')`,
    )
    .run(at('00:00:00'));
  const turn = sql.prepare(
    `INSERT INTO game_conversation_turns (id, game_id, user_id, scope, request_id, message, sent_at, job_id)
     VALUES (?, 'g1', 'u1', 'edit', ?, 'make the sky darker', ?, ?)`,
  );
  turn.run('t1', 'r1', at('10:00:00'), 'j1');
  turn.run('t2', 'r2', at('10:00:20'), 'j1');
  turn.run('t3', 'r3', at('01:00:00'), 'j-old');
  const ticket = sql.prepare(
    `INSERT INTO job_tickets (job_id, key, issue_number, repo, sig, filed_at) VALUES (?, 'T1', ?, 'Ex/Games', 's', ?)`,
  );
  ticket.run('j1', 12, at('10:00:40'));
  ticket.run('j-old', 3, at('01:00:30'));
  const event = sql.prepare(
    `INSERT INTO aiur_events (daemon_slug, seq, topic, ticket, job_id, payload, observed_at)
     VALUES ('castle', ?, ?, ?, ?, ?, ?)`,
  );
  event.run(1, 'ticket.12.lifecycle.changed', '12', 'j1', '{"lifecycle":"queued"}', at('10:01:00'));
  event.run(2, 'ticket.12.lifecycle.changed', '12', 'j1', '{"lifecycle":"running"}', at('10:02:00'));
  event.run(3, 'ticket.12.lifecycle.changed', '12', 'j1', '{"lifecycle":"running"}', at('10:30:00'));
  // Not a creator edit: the feed alone never makes a ticket part of the clock.
  event.run(4, 'ticket.99.lifecycle.changed', '99', null, '{"lifecycle":"running"}', at('10:03:00'));
  const round = sql.prepare(
    `INSERT INTO review_rounds (id, game_id, track, phase, category, round, ticket, sha, media, posted_at, verdict,
       verdict_at, verdict_source)
     VALUES (?, 'g1', ?, 'build', 'art', ?, ?, 'abc', '[]', ?, ?, ?, ?)`,
  );
  round.run('rr1', 'sky', 1, '12', at('10:07:00'), 'needs_work', at('10:10:00'), 'preview');
  round.run('rr2', 'sky', 2, '12', at('10:13:00'), 'approved', at('10:15:00'), 'preview');
  round.run('rr3', 'prototype-publish', 1, '12', at('10:20:00'), null, null, null);
  // An answer to a superseded round is kept as older feedback, not on the round.
  round.run('rr4', 'hud', 1, '14', at('10:50:00'), null, null, null);
  sql
    .prepare(`INSERT INTO older_review_feedback (round_id, verdict, answered_at) VALUES ('rr4', 'needs_work', ?)`)
    .run(at('10:52:00'));
  const live = (ticketNumber: number, clock: string, ref: string) =>
    deps.events.emit('turnaround.stage', {
      repo: 'Ex/Games',
      ticket: ticketNumber,
      stage: 'live_ready',
      at: at(clock),
      ref,
    });
  live(12, '10:06:00', 'v1');
  live(12, '10:40:00', 'v1');
  live(12, '10:12:00', 'v2');
  // With aiur off the NUC launcher starts the worker (#3313): #14 kept the launcher's time, #15 only the poller's.
  const started = sql.prepare(
    `INSERT INTO work_events (repo, issue, kind, at, detail) VALUES ('ex/games', ?, 'ticket.started', ?, ?)`,
  );
  started.run(14, at('10:45:40'), JSON.stringify({ launchedAt: at('10:45:00') }));
  started.run(14, at('10:55:40'), JSON.stringify({ launchedAt: at('10:55:00') }));
  started.run(15, at('11:01:00'), '{}');
  // An edit filed straight to the tracker records its own ask and filing.
  deps.events.emit('turnaround.stage', { repo: 'ex/games', ticket: 15, stage: 'asked', at: at('11:00:00'), ref: 't9' });
  deps.events.emit('turnaround.stage', {
    repo: 'ex/games',
    ticket: 15,
    stage: 'ticketed',
    at: at('11:00:05'),
    ref: 't9',
  });
}

it('returns every stage a creator-edit ticket reached, from its own sources, only to the internal token', async () => {
  const deps = makeDeps();
  const { app } = await makeApp(deps);
  seed(deps);
  const path = `/internal/qa/edit-turnaround?since=${encodeURIComponent(at('09:00:00'))}`;
  expect((await app.request(path)).status).toBe(401);
  const response = await app.request(path, { headers: { 'x-ogm-internal': INTERNAL_TOKEN } });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    tickets: [
      {
        repo: 'ex/games',
        ticket: 12,
        events: [
          { stage: 'asked', at: at('10:00:00') },
          { stage: 'ticketed', at: at('10:00:40') },
          { stage: 'dispatched', at: at('10:02:00') },
          { stage: 'live_ready', at: at('10:06:00') },
          { stage: 'card_visible', at: at('10:07:00') },
          { stage: 'verdict', at: at('10:10:00'), verdict: 'needs_work' },
          { stage: 'live_ready', at: at('10:12:00') },
          { stage: 'card_visible', at: at('10:13:00') },
          { stage: 'verdict', at: at('10:15:00'), verdict: 'approved' },
        ],
      },
      {
        repo: 'ex/games',
        ticket: 14,
        events: [
          { stage: 'dispatched', at: at('10:45:00') },
          { stage: 'card_visible', at: at('10:50:00') },
          { stage: 'verdict', at: at('10:52:00'), verdict: 'needs_work' },
        ],
      },
      {
        repo: 'ex/games',
        ticket: 15,
        events: [
          { stage: 'asked', at: at('11:00:00') },
          { stage: 'ticketed', at: at('11:00:05') },
          { stage: 'dispatched', at: at('11:01:00') },
        ],
      },
    ],
  });
});
