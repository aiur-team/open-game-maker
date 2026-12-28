import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { collectReleaseNotes, resolveReleaseSource } from './publish-release-notes.js';
import { findRepoMove } from '@ogm/game-repo-template/release-commit-map';

// Invoked by the trusted builder hook next to publish-assets-helper, outside the game sandbox.
const [checkout, baseArg, head, repoPath, visibility, releaseArg, tagArg, ticket] = process.argv.slice(2);
if (
  !checkout ||
  !baseArg ||
  !head ||
  repoPath === undefined ||
  !/^[a-f0-9]{40}$/u.test(head) ||
  (baseArg !== '-' && !/^[a-f0-9]{40}$/u.test(baseArg)) ||
  (visibility !== 'public' && visibility !== 'private') ||
  !releaseArg ||
  !tagArg
)
  throw new Error('invalid release notes arguments');
const git = (args: string[]) => {
  const result = spawnSync('git', ['-C', checkout, ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 30_000,
  });
  return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
};
const baseReleaseId = releaseArg === '-' ? null : releaseArg;
const baseSha = resolveReleaseSource(
  git,
  baseReleaseId,
  baseArg === '-' ? null : baseArg,
  tagArg === '-' ? null : tagArg,
  findRepoMove(homedir(), git(['remote', 'get-url', 'origin']).out),
);
process.stdout.write(
  JSON.stringify({
    baseReleaseId,
    baseSha,
    entries: collectReleaseNotes({
      git,
      base: baseSha,
      head,
      repoPath,
      publicRepo: visibility === 'public',
      ticket,
      requireClassified: true,
    }),
  }),
);
