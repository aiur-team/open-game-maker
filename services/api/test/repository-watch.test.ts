import { schema } from '@ogm/db';
import { afterEach, expect, it, vi } from 'vitest';

import { artifactEpoch } from '../src/artifacts/session-grants.js';
import { ensureMainBranch } from '../src/design/store.js';
import { repositoryWatcher } from '../src/games/repository-watch.js';
import { setup as setUpNotices } from '../src/notify/routes.js';
import { listNotifications } from '../src/notify/store.js';
import { addFurtherOwner } from './helpers.js';
import { ids, now, setup } from './release-fixtures.js';

const { branches, games, sceneSettings } = schema;
const second = { game: 'g_00000000-0000-4000-8000-000000000009', owner: 'u_00000000-0000-4000-8000-000000000012' };
const OWNER = 'u_00000000-0000-4000-8000-000000000011';
const further = {
  kind: 'user',
  userId: 'u_00000000-0000-4000-8000-000000000071',
  platformRole: 'none',
  capability: 'creator',
  email: 'further@example.test',
} as const;
afterEach(() => void vi.unstubAllGlobals());

/** Two games in one repository, one in another that stays private, and one that is a folder of the instance's. */
function studio() {
  const { deps } = setup();
  setUpNotices(deps);
  const first = deps.db.select().from(games).get()!;
  const place = { githubOwner: 'Example', githubRepo: 'Shared', githubPath: '' };
  deps.db
    .update(games)
    .set({ title: 'Lantern', ownerId: OWNER, ...place })
    .run();
  const more = { ...first, createdAt: now, ownerId: second.owner, githubPath: '' };
  deps.db
    .insert(games)
    .values([
      { ...more, id: second.game, slug: 'harbour', title: 'Harbour', githubOwner: 'example', githubRepo: 'shared' },
      { ...more, id: 'g_other', slug: 'other', title: 'Other', githubOwner: 'example', githubRepo: 'other' },
      { ...more, id: 'g_zoo', slug: 'zoo', githubOwner: 'example', githubRepo: 'folders', githubPath: 'games/zoo' },
    ])
    .run();
  ensureMainBranch(deps.sqlite, second.game);
  let count = 0;
  const version = (name: string, gitSha: string | null, status: 'active' | 'merged' = 'active') => {
    const id = `b_${(count += 1)}`;
    const made = { status, createdBy: OWNER, createdAt: now, forkParentBranchId: ids.main };
    deps.db
      .insert(branches)
      .values({ ...made, id, gameId: ids.game, name, gitRef: `branch/${id}`, gitSha })
      .run();
  };
  let answer = (): Response => Response.json({ visibility: 'private' });
  const asked: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(new URL(url).pathname);
    return url.endsWith('/shared/visibility') || url.endsWith('/Shared/visibility')
      ? answer()
      : Response.json({ visibility: 'private' });
  });
  return {
    ...{ deps, asked, version },
    says: (next: () => Response) => (answer = next),
    look: () => repositoryWatcher(deps)(),
    recorded: () =>
      deps.db
        .select({ is: games.repoVisibility })
        .from(games)
        .orderBy(games.slug)
        .all()
        .map(({ is }) => is),
    told: (user: string) => listNotifications(deps.sqlite, user, {}).map(({ title, body }) => [title, body]),
  };
}

it('follows a repository that was made public on GitHub, and tells each owner once', async () => {
  const { deps, asked, version, says, look, recorded, told } = studio();
  version('Night mode', 'b'.repeat(40));
  version('Boss rush', 'c'.repeat(40));
  version('Only in the studio', null);
  version('Released long ago', 'd'.repeat(40), 'merged');
  deps.db.insert(sceneSettings).values({ gameId: ids.game, scene: 'cellar', name: 'The cellar', inPool: false }).run();
  addFurtherOwner(deps, ids.game, further);
  await look();
  expect(asked).toHaveLength(2);
  expect(recorded()).toEqual(['private', 'private', 'private', 'private']);

  says(() => Response.json({ visibility: 'public' }));
  await look();
  /* By slug: castle-game and harbour share the repository. */
  expect(recorded()).toEqual(['public', 'public', 'private', 'private']);
  const lantern = [
    'Lantern is public on GitHub now',
    'Everyone can read its unreleased work: Night mode, Boss rush, The cellar.',
  ];
  expect(told(OWNER)).toEqual([lantern]);
  expect(told(further.userId)).toEqual([lantern]);
  expect(told(second.owner)).toEqual([['Harbour is public on GitHub now', 'Everyone can read its files.']]);
  expect(artifactEpoch(deps.db, 'game', ids.game)).not.toBe('');

  await look();
  expect([told(OWNER), told(second.owner).length]).toEqual([[lantern], 1]);
});

it.each([
  ['an unknown visibility', () => Response.json({ visibility: 'unknown' })],
  ['a refusal', () => Response.json({ error: 'unauthorized' }, { status: 401 })],
  [
    'no answer',
    () => {
      throw new TypeError('fetch failed');
    },
  ],
])('leaves the record alone on %s', async (_label, answer) => {
  const { says, look, recorded, told } = studio();
  says(answer);
  await look();
  expect(recorded()).toEqual(['private', 'private', 'private', 'private']);
  expect(told(OWNER)).toEqual([]);
});

it('names as many versions as a notice holds', async () => {
  const { version, says, look, told } = studio();
  for (let index = 0; index < 30; index += 1) version(`${index} ${'long '.repeat(10)}`, 'b'.repeat(40));
  says(() => Response.json({ visibility: 'public' }));
  await look();
  expect(told(OWNER)[0]![1]).toMatch(/^Everyone can read its unreleased work: 0 long .* and \d+ more\.$/u);
});
