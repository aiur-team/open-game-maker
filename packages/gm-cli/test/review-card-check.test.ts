import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, it, vi } from 'vitest';

import { testTempDir as tempDir } from '../../../scripts/test/temp-directories.js';
import type { GmContext } from '../src/command.js';
import { command } from '../src/commands/review/card-check.js';
import { writeApprovedStateReceipt } from '../src/look/approved-state-receipt.js';
import { workRead } from '../src/work-io.js';

vi.mock('../src/work-io.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/work-io.js')>()),
  workRead: vi.fn(),
}));

const repo = 'its-everdred/open-game-maker';
const ticketUrl = `https://github.com/${repo}/issues/3183`;
const feedback = {
  source: `${ticketUrl}#issuecomment-79`,
  answers: [
    { quote: 'we lost  the P2 colors', response: 'P2 charges in violet.' },
    { quote: 'fire looks terrtible', response: 'The clip shows the restored flame and collision.' },
  ],
};
const note = (id: number, body: string, login = 'its-everdred') => ({
  html_url: `${ticketUrl}#issuecomment-${id}`,
  user: { login },
  body,
  created_at: `2026-12-17T00:00:${id - 50}Z`,
});
const source = note(79, 'Kevin’s review of Battle HUD round 5\n“we lost  the P2 colors”\n“fire looks terrtible”');

function mockNotes(...comments: ReturnType<typeof note>[]) {
  vi.mocked(workRead).mockResolvedValue(comments.map((entry) => JSON.stringify(entry)).join('\n'));
}

async function check(card: object, cwd = tempDir('gm-review-card-')) {
  const file = join(cwd, 'card.json');
  writeFileSync(file, JSON.stringify({ repo, ticket: 3183, ...card }));
  const out: string[] = [];
  const ctx = { cwd, out: (line: string) => out.push(line) } as GmContext;
  try {
    const code = await command.run(ctx, [file], {});
    return { code, out, error: '' };
  } catch (error) {
    return { code: 1, out, error: (error as Error).message };
  }
}

beforeEach(() => vi.mocked(workRead).mockReset());

it('returns ordered verbatim ask-and-answer rows from the ticket’s latest creator feedback', async () => {
  mockNotes(source, note(80, '## Agent Workpad\nAgent progress only.'));
  const result = await check({ creator_feedback: feedback });
  expect(result.code).toBe(0);
  expect(JSON.parse(result.out.join('\n'))).toEqual({ creatorFeedback: feedback });
});

it('rejects a stale feedback link once a newer creator review is present', async () => {
  mockNotes(source, note(81, "Kevin's review of round 6: Keep the flames from covering the controls."));
  const result = await check({ creator_feedback: feedback });
  expect(result.error).toContain('newer creator feedback');
});

it('requires a response for each individually quoted bullet in a relayed verdict', async () => {
  mockNotes({ ...source, body: `${source.body}\n- Landscape: "keep score in the gutters"` });
  const result = await check({ creator_feedback: feedback });
  expect(result.error).toContain('each quoted note');
});

it('rejects missing, paraphrased, untrusted, and cross-ticket feedback', async () => {
  expect((await check({})).error).toContain('creator_feedback');
  mockNotes(source);
  const paraphrase = { ...feedback, answers: [{ quote: 'we lost the P2 colors', response: 'Violet is back.' }] };
  expect((await check({ creator_feedback: paraphrase })).error).toContain('verbatim');
  mockNotes(note(79, source.body, 'unrelated'));
  expect((await check({ creator_feedback: feedback })).error).toContain('creator');
  expect(
    (await check({ creator_feedback: { ...feedback, source: feedback.source.replace('3183', '1980') } })).error,
  ).toContain('ticket');
});

it('requires a comparison staged inside the card directory for a declared approved screen', async () => {
  mockNotes(source);
  const cwd = tempDir('gm-review-card-comparison-');
  const card = { creator_feedback: feedback, approved_screen: 'battle-hud', approved_candidate_head: 'a'.repeat(40) };
  expect((await check(card, cwd)).error).toContain('approved_comparison');

  const outside = tempDir('gm-review-card-outside-');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVM0AAAAASUVORK5CYII=',
    'base64',
  );
  writeFileSync(join(outside, 'proof.png'), png);
  symlinkSync(join(outside, 'proof.png'), join(cwd, 'proof.png'));
  expect((await check({ ...card, approved_comparison: 'proof.png' }, cwd)).error).toContain('inside the card');

  mkdirSync(join(cwd, 'media'));
  const path = join(cwd, 'media', 'proof.png');
  writeFileSync(path, png);
  const withComparison = { ...card, approved_comparison: 'media/proof.png' };
  expect((await check(withComparison, cwd)).error).toContain('passing gm check approved-state receipt');
  await writeApprovedStateReceipt(path, {
    screen: card.approved_screen,
    decision: 'kept-meter',
    approvedHead: 'b'.repeat(40),
    approvedStill: `sha256:${'c'.repeat(64)}`,
    approvalSource: `${ticketUrl}#issuecomment-72`,
    elements: ['meter'],
    candidateHead: card.approved_candidate_head,
    passed: true,
  });
  const result = await check(withComparison, cwd);
  expect(result.code).toBe(0);
  expect(JSON.parse(result.out.join('\n')).approvedComparisons).toEqual([
    { file: 'media/proof.png', note: 'Approved round (left) · This round (right)' },
  ]);
  writeFileSync(path, Buffer.concat([png, Buffer.from('stale sheet bytes')]));
  expect((await check(withComparison, cwd)).error).toContain('passing gm check approved-state receipt');
});
