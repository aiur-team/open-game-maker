import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReviewSubmission } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import type { GmContext } from '../src/command.js';
import { command as reviewPost } from '../src/commands/review/post.js';
import { reviewScreenLocks, verifyReviewSubmissionComparisons } from '../src/review-approval-evidence.js';
import { stagedReviewTarget } from '../src/review-card-target.js';
import { writeApprovedStateReceipt } from '../src/look/approved-state-receipt.js';

const answerSource = 'https://github.com/its-everdred/open-game-maker/issues/3183#issuecomment-77';
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVM0AAAAASUVORK5CYII=',
  'base64',
);

function fixture() {
  const root = testTempDir('review-target-');
  const game = join(root, 'games/locked');
  mkdirSync(join(game, 'docs'), { recursive: true });
  writeFileSync(join(game, 'gm.manifest.json'), '{}');
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('-c', 'user.name=QA', '-c', 'user.email=qa@example.com', 'commit', '--allow-empty', '-qm', 'fixture');
  const approvedHead = git('rev-parse', 'HEAD');
  const approvedStill = `sha256:${'b'.repeat(64)}`;
  writeFileSync(
    join(game, 'docs/decisions.json'),
    JSON.stringify([
      {
        id: 'kept-meter',
        area: 'HUD',
        question: 'Keep the meter?',
        why: 'Retain the approved meter.',
        options: [{ label: 'Approved', media: 'still' }],
        recommendation: 'Approved',
        sources: [],
        ticket: 3183,
        status: 'answered',
        answer: 'Keep the meter',
        answer_source: answerSource,
        answered_at: '2026-12-17',
        approved_state: {
          screen: 'battle-hud',
          head: approvedHead,
          still: approvedStill,
          scenario: 'battle',
          viewport: 'phone-portrait',
          paths: ['src/hud'],
          elements: [{ id: 'meter', x: 1, y: 1, w: 2, h: 2 }],
        },
      },
    ]),
  );
  git('add', 'games');
  git('-c', 'user.name=QA', '-c', 'user.email=qa@example.com', 'commit', '-qm', 'lock');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { root, game, approvedHead, approvedStill, candidateHead: git('rev-parse', 'HEAD') };
}

it('requires comparisons for staged cards identified by the approval ticket despite omitted card scope', async () => {
  const { root } = fixture();
  const read = vi.fn().mockResolvedValue(JSON.stringify({ labels: [] }));
  const result = await stagedReviewTarget(
    root,
    'its-everdred/open-game-maker',
    { ticket: '3183', identifiers: [] },
    read,
  );
  expect(result.locks.map(({ id }) => id)).toEqual(['kept-meter']);
});

it('requires review evidence when the CI screen gate covers an unlisted game source path', () => {
  const f = fixture();
  const locks = reviewScreenLocks(f.root, f.game, '918', [], ['games/locked/src/ui/hud.css']);
  expect(locks.map(({ id }) => id)).toEqual(['kept-meter']);
});

it('requires direct submissions to attach a receipt matching the trusted decision and approved elements', async () => {
  const f = fixture();
  const submission: ReviewSubmission = {
    id: 'd9428888-122b-4b0e-b1c8-9f7900000003',
    track: 'battle-hud',
    phase: 'build',
    category: 'art',
    ticket: '918',
    sha: f.candidateHead,
    media: [{ kind: 'still', ref: 'file:compare.png' }],
  };
  const verify = () => verifyReviewSubmissionComparisons(f.root, f.game, f.game, submission);
  const round = join(f.game, 'submission.json');
  writeFileSync(round, JSON.stringify(submission));
  const ctx = { cwd: f.game } as GmContext;
  await expect(reviewPost.run(ctx, [round], {})).rejects.toThrow('matching receipt for battle-hud (kept-meter)');
  const file = join(f.game, 'compare.png');
  writeFileSync(file, png);
  const proof = {
    screen: 'battle-hud',
    decision: 'kept-meter',
    approvedHead: f.approvedHead,
    approvedStill: f.approvedStill,
    approvalSource: answerSource,
    candidateHead: f.candidateHead,
    passed: true,
  };
  await writeApprovedStateReceipt(file, { ...proof, elements: ['different'] });
  await expect(verify()).rejects.toThrow('matching receipt for battle-hud (kept-meter)');
  await writeApprovedStateReceipt(file, { ...proof, elements: ['meter'] });
  await expect(verify()).resolves.toEqual(new Set(['file:compare.png']));
});
