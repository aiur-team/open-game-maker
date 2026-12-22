import { spawnSync } from 'node:child_process';
import { releaseNoteProblems } from './release-note-guard.js';

const [checkout, base, head, branch] = process.argv.slice(2);
try {
  if (!checkout || !base || !head || !branch || ![base, head].every((sha) => /^[a-f0-9]{40}$/u.test(sha))) {
    throw new Error('Expected a checkout, full base and head SHAs, and the PR branch.');
  }
  const git = (args: string[]) => {
    const result = spawnSync('git', ['-C', checkout, ...args], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 30_000,
    });
    return { ok: result.status === 0, out: result.stdout ?? '', err: result.stderr ?? '' };
  };
  const problems = releaseNoteProblems({ git, base, head, branch });
  if (problems.length) {
    console.log(problems.join('\n'));
    process.exitCode = 3;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
