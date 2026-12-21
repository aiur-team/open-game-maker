import { expect, it, vi } from 'vitest';
import { closeQaPlannerBranches } from '../src/qa-new-game-planner-branches.js';
import { closeQaScopePulls } from '../src/qa-new-game-open-pulls.js';

const repo = 'example/games';
const folder = 'games/qa';
const branch = 'aiur/42';
const sha = 'a'.repeat(40);
const root = `/repos/${repo}`;

it('deletes only a checkpointed planner branch with game-confined changes and checks the deletion', async () => {
  let deleted = false;
  const request = vi.fn(async (method: string, path: string): Promise<unknown> => {
    if (path.includes('matching-refs'))
      return deleted
        ? []
        : [
            { ref: `refs/heads/${branch}`, object: { sha } },
            { ref: 'refs/heads/aiur/420', object: { sha } },
          ];
    if (path.includes('/compare/')) return { status: 'ahead', files: [{ filename: 'games/qa/docs/decisions.json' }] };
    if (path.includes('/pulls?')) return [];
    if (method === 'DELETE') {
      deleted = true;
      return {};
    }
    throw new Error('unexpected request');
  });
  await closeQaPlannerBranches(repo, folder, [42], [{ branch, sha }], request);
  expect(request).toHaveBeenCalledWith('DELETE', `${root}/git/refs/heads/${branch}`);
  expect(request).not.toHaveBeenCalledWith('DELETE', `${root}/git/refs/heads/aiur/420`);
});

it('fails closed if the planner pushed without a checkpoint or changed another game', async () => {
  const request = vi.fn(async (_method: string, path: string): Promise<unknown> => {
    if (path.includes('matching-refs')) return [{ ref: `refs/heads/${branch}`, object: { sha } }];
    if (path.includes('/compare/'))
      return { status: 'ahead', files: [{ filename: 'games/other/docs/decisions.json' }] };
    throw new Error('unexpected request');
  });
  await expect(closeQaPlannerBranches(repo, folder, [42], [], request)).rejects.toThrow(/uncheckpointed/);
  await expect(closeQaPlannerBranches(repo, folder, [42], [{ branch, sha }], request)).rejects.toThrow(/other files/);
  expect(request.mock.calls.every(([method]) => method === 'GET')).toBe(true);
});

it('refuses a PR merely linked to the plan-only issue', async () => {
  const pull = { number: 70, state: 'open', body: 'Closes #42', changed_files: 1 };
  const request = vi.fn(async (_method: string, path: string): Promise<unknown> => {
    if (path.includes('/pulls?')) return [pull];
    if (path.includes('/timeline?')) return [];
    if (path.endsWith('/pulls/70')) return pull;
    if (path.includes('/files?')) return [{ filename: 'games/qa/docs/decisions.json' }];
    throw new Error('unexpected request');
  });
  await expect(closeQaScopePulls(repo, folder, [], request, undefined, [42])).rejects.toThrow(/plan-only/);
  expect(request.mock.calls.every(([method]) => method === 'GET')).toBe(true);
});
