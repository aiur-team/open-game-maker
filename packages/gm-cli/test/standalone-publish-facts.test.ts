import { expect, it } from 'vitest';
import { readFacts } from '../src/publish-facts.js';

it('exposes the registered daemon port with the standalone publish identity', async () => {
  const answer = {
    game: { id: 'g_demo', slug: 'demo', repo: { owner: 'Example', name: 'Standalone', path: '' } },
    daemon: { port: 4011, checkoutPath: '/fixture' },
    servingBuild: { id: 'build_demo', gitSha: 'a'.repeat(40), releaseId: 'release_demo' },
    publishedBuild: { gitSha: 'a'.repeat(40), releaseId: 'release_demo', gitTag: 'demo/v1' },
  };
  const facts = await readFacts('http://127.0.0.1', 'fixture', 'demo', async () => ({
    status: 200,
    body: JSON.stringify(answer),
  }));
  expect(facts).toMatchObject({
    gameId: 'g_demo',
    slug: 'demo',
    repoPath: '',
    checkout: '/fixture',
    daemonPort: 4011,
    servingBuildId: 'build_demo',
  });
});
