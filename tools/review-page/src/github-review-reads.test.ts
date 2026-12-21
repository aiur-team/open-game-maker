import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { cachedReviewReads } from './github-review-reads.ts';

it('refreshes label lists every tick, reuses unchanged details, and expires cached PR evidence', () => {
  const state = mkdtempSync(join(tmpdir(), 'review-reads-'));
  let version = 'first';
  let now = 10_000;
  const run = vi.fn((_program: string, args: string[]) =>
    args[1] === 'list' && args[0] === 'issue' ? JSON.stringify([{ number: 12, updatedAt: version }]) : '[]',
  );
  const list = ['issue', 'list', '--repo', 'owner/repo'];
  const details = ['issue', 'view', '12', '--repo', 'owner/repo'];
  const prs = ['pr', 'list', '--repo', 'owner/repo', '--search', '#12 in:body'];
  const events = ['api', 'repos/owner/repo/issues/12/events?per_page=100'];
  const tick = () => {
    const cache = cachedReviewReads(state, run, () => now);
    for (const args of [list, details, prs, events]) cache.read('gh', args, state);
    cache.save();
  };
  try {
    tick();
    expect(run).toHaveBeenCalledTimes(4);
    now += 60_000;
    tick();
    expect(run).toHaveBeenCalledTimes(5);
    version = 'new round';
    tick();
    expect(run).toHaveBeenCalledTimes(9);
    now += 240_000;
    tick();
    expect(run).toHaveBeenCalledTimes(13);
  } finally {
    rmSync(state, { recursive: true, force: true });
  }
});
