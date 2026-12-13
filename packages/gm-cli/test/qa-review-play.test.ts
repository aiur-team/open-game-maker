import { expect, it, vi } from 'vitest';
import type { GmContext } from '../src/context.js';

const checkReviewPlay = vi.hoisted(() => vi.fn());
const release = vi.hoisted(() => vi.fn());
vi.mock('@ogm/gm-verify', () => ({
  checkReviewPlay,
  acquireSlot: async () => ({ release }),
  pageExceededMemory: async () => false,
}));
import { command } from '../src/commands/qa/review-play.js';

it('passes the exact scenario and storage state to the WebKit checker and reports its failure', async () => {
  const url = 'https://app.example.test/live/game/12?scenario=one';
  const out = vi.fn();
  checkReviewPlay.mockResolvedValue({ url, browser: 'webkit', verdict: 'fail', reason: 'WebKit tab crash' });
  const ctx = { json: true, out, fields: null, config: {} } as unknown as GmContext;
  expect(await command.run(ctx, [url], { 'storage-state': 'qa.json' })).not.toBe(0);
  expect(checkReviewPlay).toHaveBeenCalledWith(url, 'qa.json');
  expect(release).toHaveBeenCalledOnce();
  expect(JSON.parse(out.mock.calls[0]![0])).toMatchObject({ verdict: 'fail', reason: 'WebKit tab crash' });
});

it('prints the unchecked scenario note with a pass', async () => {
  const out = vi.fn();
  checkReviewPlay.mockResolvedValue({
    verdict: 'pass',
    scenarioUnchecked: 'scenario unchecked: the build declares no scenarios',
  });
  const ctx = { json: false, out, fields: null, config: {} } as unknown as GmContext;
  expect(await command.run(ctx, ['https://app.example.test/play/old?scenario=one'], {})).toBe(0);
  expect(out.mock.calls.map(([line]) => line)).toEqual([
    'pass: iPhone WebKit survived 60 seconds',
    'scenario unchecked: the build declares no scenarios',
  ]);
});

it('requires the QA role when requested by the review relay', async () => {
  const out = vi.fn();
  checkReviewPlay.mockResolvedValue({ verdict: 'fail', failure: 'qa_role_required', reason: 'wrong role' });
  const ctx = { json: true, out, fields: null, config: {} } as unknown as GmContext;
  expect(
    await command.run(ctx, ['https://app.example.test/play/game'], { 'storage-state': 'qa.json', 'require-qa': true }),
  ).not.toBe(0);
  expect(checkReviewPlay).toHaveBeenCalledWith('https://app.example.test/play/game', 'qa.json', undefined, {
    requireQa: true,
  });
  expect(JSON.parse(out.mock.calls[0]![0])).toMatchObject({ failure: 'qa_role_required' });
});

it('requires a signed-in session for live review links', async () => {
  const out = vi.fn();
  checkReviewPlay.mockResolvedValue({ verdict: 'fail', failure: 'session_expired', reason: 'expired' });
  const ctx = { json: true, out, fields: null, config: {} } as unknown as GmContext;
  const live = 'https://app.example.test/live/game/42';
  expect(await command.run(ctx, [live], { 'storage-state': 'live.json', 'require-session': true })).not.toBe(0);
  expect(checkReviewPlay).toHaveBeenCalledWith(live, 'live.json', undefined, { requireSession: true });
});
