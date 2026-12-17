import { expect, it, vi } from 'vitest';
import type { GmContext } from '../src/command.js';
import { linkedProofProblems, reviewProofProblems } from '../src/review-proof-check.js';
import { workRead } from '../src/work-io.js';

vi.mock('../src/work-io.js', () => ({ workRead: vi.fn() }));

it('keeps a proof-required release PR from closing its ticket at merge', () => {
  const localTests = '\n\n## Local tests\n- Post-deploy check: Record a real two-phone match.\n';
  const proof = '- Real-path proof required: Record a real two-phone match.\n';
  expect(reviewProofProblems(`Closes #42${localTests}`)).toEqual([]);
  expect(reviewProofProblems(`Refs #42${localTests}${proof}`)).toEqual([]);
  expect(reviewProofProblems(`Closes #42${localTests}${proof}`)).toHaveLength(1);
  expect(reviewProofProblems(`Resolves team/games#42${localTests}${proof}`)).toHaveLength(1);
  expect(reviewProofProblems(`Fixes https://github.com/team/games/issues/42${localTests}${proof}`)).toHaveLength(1);
});

it('honors the linked ticket requirement when the PR omits it', () => {
  const issues = [{ number: 42, body: 'Real-path proof required: Watch the garbage transfer.' }];
  expect(reviewProofProblems('Closes #42', issues)).toEqual([expect.stringContaining('#42')]);
  expect(reviewProofProblems('Closes #11 and #42', issues)).toHaveLength(1);
  expect(reviewProofProblems('Closes #11\nRefs #42', issues)).toEqual([]);
});

it('reads qualified issue requirements from the referenced repository', async () => {
  const ctx = {} as GmContext;
  vi.mocked(workRead).mockResolvedValue(JSON.stringify({ body: 'Real-path proof required: Play a real match.' }));
  const body = 'Fixes team/games#42\nCloses https://github.com/team/games/issues/42\nRefs team/core#43';
  expect(await linkedProofProblems(ctx, body, false)).toEqual([expect.stringContaining('team/games#42')]);
  expect(workRead).toHaveBeenCalledExactlyOnceWith(ctx, 'gh', ['api', 'repos/team/games/issues/42']);
});

it('checks a local closing link when related-work lookup is skipped', async () => {
  const ctx = {} as GmContext;
  vi.mocked(workRead).mockClear();
  vi.mocked(workRead).mockResolvedValue(
    JSON.stringify({ body: 'Real-path proof required: Test the deployed result.' }),
  );
  expect(await linkedProofProblems(ctx, 'Closes #42', true)).toEqual([expect.stringContaining('#42')]);
  expect(workRead).toHaveBeenCalledExactlyOnceWith(ctx, 'gh', ['api', 'repos/{owner}/{repo}/issues/42']);
});
