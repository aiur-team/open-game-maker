import { expect, it } from 'vitest';
import { readFacts } from '../src/publish-facts.js';

it.each([
  { releaseSha: 'b'.repeat(40), servingReleaseId: 'release_demo', servingBuildId: 'build_demo' },
  { releaseSha: null, servingReleaseId: 'release_demo', servingBuildId: 'build_demo' },
  { releaseSha: 'b'.repeat(40), servingReleaseId: 'release_prior', servingBuildId: null },
])('associates the serving build by release ID ($servingReleaseId, $releaseSha)', async (expected) => {
  const answer = {
    game: { id: 'g_demo', slug: 'demo', repo: { owner: 'Example', name: 'Standalone', path: '' } },
    daemon: { port: 4011, checkoutPath: '/fixture' },
    servingBuild: { id: 'build_demo', gitSha: 'a'.repeat(40), releaseId: expected.servingReleaseId },
    publishedBuild: { gitSha: expected.releaseSha, releaseId: 'release_demo', gitTag: 'demo/v1' },
  };
  const request = async () => ({ status: 200, body: JSON.stringify(answer) });
  const facts = await readFacts('http://127.0.0.1', 'fixture', 'demo', request, '/nonexistent');
  expect(facts).toMatchObject({
    gameId: 'g_demo',
    slug: 'demo',
    repoPath: '',
    checkout: '/fixture',
    daemonPort: 4011,
    publishedBuildSha: expected.releaseSha,
    publishedReleaseId: 'release_demo',
    servingBuildId: expected.servingBuildId,
    servingBuildSha: expected.servingBuildId ? 'a'.repeat(40) : null,
  });
});
