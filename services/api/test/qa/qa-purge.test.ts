import { execFileSync } from 'node:child_process';
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';
import { migrate, openDb, schema } from '@ogm/db';

import { testTempDir } from '../../../../scripts/test/temp-directories.js';

const script = fileURLToPath(new URL('../../../../ops/bin/ogm-qa-accounts-purge', import.meta.url));
const AT = '2026-12-06T10:00:00.000Z';

function seededHost() {
  const dir = testTempDir('ogm-qa-purge-');
  writeFileSync(join(dir, 'api.env'), `OGM_DATA_DIR=${dir}\nOGM_APP_ORIGIN=https://app.example.test\n`);
  const path = join(dir, 'ogm.sqlite3');
  const { sqlite, db } = openDb(path);
  migrate({ sqlite });
  const account = (id: string, email: string, addedBy: string, role: 'maker' | 'admin' = 'maker') => {
    db.insert(schema.allowedUsers).values({ email, role, addedBy, addedAt: AT }).run();
    const now = new Date(AT);
    db.insert(schema.user).values({ id, email, name: id, emailVerified: true, createdAt: now, updatedAt: now }).run();
    db.insert(schema.session)
      .values({ id: `s_${id}`, token: id, userId: id, expiresAt: now, createdAt: now, updatedAt: now })
      .run();
  };
  account('u_owner', 'kit@example.test', 'env', 'admin');
  account('u_old', 'qa@app.example.test', 'qa');
  account('u_player', 'qa-player@app.example.test', 'u_owner');
  account('u_maker', 'qa-health-maker@app.example.test', 'qa-health');
  account('u_maker_2', 'qa-health-maker-2@app.example.test', 'qa-health');
  for (const [id, ownerId] of [
    ['g_real', 'u_owner'],
    ['g_qa', 'u_old'],
  ] as const)
    db.insert(schema.games)
      .values({ id, ownerId, title: id, visibility: 'private', repoVisibility: 'private', createdAt: AT })
      .run();
  db.insert(schema.reports)
    .values({
      id: 'r_1',
      gameId: 'g_real',
      buildHash: 'a',
      signature: 's',
      route: 'stored',
      reproduction: 'not_reproducible',
      reporterId: 'u_old',
      approval: 'pending',
      createdAt: AT,
    })
    .run();
  const invitation = { kind: 'play' as const, gameId: 'g_real', createdAt: AT, expiresAt: AT };
  db.insert(schema.invitations)
    .values([
      { ...invitation, id: 'i_to_qa', email: 'qa-player@app.example.test', inviterId: 'u_owner', tokenHash: 'a' },
      { ...invitation, id: 'i_from_qa', email: 'kit@example.test', inviterId: 'u_old', tokenHash: 'b' },
    ])
    .run();
  // A doomed account's accepted invite, and a person's access that rests on an invite from a QA account.
  db.insert(schema.gameGrants)
    .values([
      { gameId: 'g_real', userId: 'u_player', sourceInviteId: 'i_to_qa' },
      { gameId: 'g_real', userId: 'u_owner', sourceInviteId: 'i_from_qa' },
    ])
    .run();
  const invitations = () =>
    db
      .select()
      .from(schema.invitations)
      .all()
      .map((row) => row.id);
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [script, ...args], { env: { OGM_ENV_DIR: dir }, encoding: 'utf8' });
  const state = () => ({
    users: db
      .select()
      .from(schema.user)
      .all()
      .map((user) => user.id)
      .sort(),
    games: db
      .select()
      .from(schema.games)
      .all()
      .map((game) => game.id),
    sessions: db
      .select()
      .from(schema.session)
      .all()
      .map((session) => session.userId),
    reports: db
      .select()
      .from(schema.reports)
      .all()
      .map((report) => report.approval),
  });
  return { dir, run, state, invitations };
}

describe('ogm-qa-accounts-purge', () => {
  it('changes nothing without --apply', () => {
    const { dir, run, state } = seededHost();
    const before = state();
    expect(run()).toContain('delete 2 account(s): qa-player@app.example.test, qa@app.example.test');
    expect(state()).toEqual(before);
    expect(readdirSync(dir).filter((name) => name.includes('before-qa-purge'))).toEqual([]);
  });

  it('backs up, deletes all but the fixed accounts, their games and sessions, and archives their reports', () => {
    const { dir, run, state, invitations } = seededHost();
    run('--apply');
    expect(invitations()).toEqual(['i_from_qa']);
    expect(state()).toEqual({
      users: ['u_maker', 'u_maker_2', 'u_owner'],
      games: ['g_real'],
      sessions: ['u_owner'],
      reports: ['archived'],
    });
    expect(readdirSync(dir).filter((name) => name.includes('before-qa-purge'))).not.toEqual([]);
  });
});
