import { schema } from '@ogm/db';
import { expect, it } from 'vitest';
import { readCreatorNames, setCreatorNames } from '../src/operator/creator-names.js';
import { makeDeps } from './helpers.js';

function world() {
  const { db } = makeDeps();
  const at = new Date();
  const person = { email: 'owner@example.test', emailVerified: true, createdAt: at, updatedAt: at };
  db.insert(schema.user)
    .values({ id: 'owner', name: 'Old Name', ...person })
    .run();
  const game = { ownerId: 'owner', visibility: 'private', repoVisibility: 'private', createdAt: '2026-12-01' } as const;
  db.insert(schema.games)
    .values([
      { id: 'g_1', title: 'One', ...game },
      { id: 'g_2', title: 'Two', ...game },
    ])
    .run();
  const shown = () => ({
    account: db.select().from(schema.user).get()!.name,
    games: db
      .select()
      .from(schema.games)
      .all()
      .map(({ creatorName }) => creatorName),
  });
  return { db, shown };
}

it("writes the names of the instance's setting", () => {
  const { db, shown } = world();
  const names = readCreatorNames('{"accounts":{"owner":"Captain Reed"},"games":{"g_2":"Pip"}}');
  expect(setCreatorNames(db, names)).toBe(2);
  expect(shown()).toEqual({ account: 'Captain Reed', games: [null, 'Pip'] });
});

it('changes nothing without the setting, and nothing at all when one ID is wrong', () => {
  const { db, shown } = world();
  const before = shown();
  expect(setCreatorNames(db, readCreatorNames(undefined))).toBe(0);
  expect(() => setCreatorNames(db, { accounts: { owner: 'Captain Reed' }, games: { Pip: 'g_2' } })).toThrow(
    /^no game has the ID of entry 2$/u,
  );
  expect(shown()).toEqual(before);
});

it.each(['Captain Reed', '{"owner":"Captain Reed"}', '{"accounts":{"owner":""}}'])(
  'refuses the setting %s without repeating it',
  (setting) => expect(() => readCreatorNames(setting)).toThrow(/^OGM_CREATOR_NAMES (?!.*Reed)/u),
);
