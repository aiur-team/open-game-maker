import type { WorkRef, WorkRunner } from '@ogm/contracts';
import { describe, expect, it, vi } from 'vitest';

import { createMirror } from '../../src/build-chat/aiur-mirror.js';
import { getChatRow, insertChatRow } from '../../src/build-chat/store.js';
import { chatJob, jobTable, JOB_ID, makeChatDeps, type FakeAiur } from './setup.js';

const ref: WorkRef = { repo: 'owner/games', issue: 142 };

function setup(job = chatJob({ aiur: null, work: ref }), message?: WorkRunner['message']) {
  const aiur = { message: vi.fn(), progress: vi.fn() } as unknown as FakeAiur & { message: ReturnType<typeof vi.fn> };
  const deps = makeChatDeps(jobTable(job), aiur);
  const runner = {
    file: vi.fn(),
    start: vi.fn(),
    cancel: vi.fn(),
    read: vi.fn(),
    message: vi.fn(
      message ??
        (async (to: WorkRef, _text: string, key: string) => ({ ref: to, key, generation: 1, applied: true, at: '' })),
    ),
  } satisfies WorkRunner;
  const mirror = createMirror({
    sqlite: deps.sqlite,
    jobs: () => deps.registry.chatJobs,
    clientFor: () => deps.registry.aiurClientFor,
    runner: () => runner,
    blobStore: deps.blobStore,
    publish: vi.fn(),
    log: deps.log,
    sleep: async () => {},
  });
  const post = (text: string) =>
    insertChatRow(deps.sqlite, { jobId: JOB_ID, actor: 'creator', kind: 'text', text, mirrorState: 'pending' }).row!;
  return { deps, mirror, runner, aiur, post };
}

// A follow-up typed in build chat (or spoken in an edit call) must reach the worker with aiur stopped (#3432).
describe('build chat to the work runner', () => {
  it('sends a creator follow-up on app-filed work to its ticket through the runner, keyed by the row', async () => {
    const { mirror, runner, aiur, post, deps } = setup();
    const row = post('make the door red');
    await mirror.mirror(row.id);
    expect(runner.message).toHaveBeenCalledExactlyOnceWith(ref, 'make the door red', row.id);
    expect(aiur.message).not.toHaveBeenCalled();
    expect(getChatRow(deps.sqlite, row.id)?.mirrorState).toBe('sent');
  });

  it('marks the row failed when the runner cannot post, and never as sent', async () => {
    const { mirror, post, deps } = setup(undefined, async () => {
      throw new Error('github down');
    });
    const row = post('make the door red');
    await mirror.mirror(row.id);
    expect(getChatRow(deps.sqlite, row.id)?.mirrorState).toBe('failed');
  });

  // Review #5: a GitHub call that never answers must fail the attempt, not hold every later message behind it.
  it('times out a hung runner post and retries it under the same key', async () => {
    const hung = vi.fn((_ref: WorkRef, _text: string, _key: string) => new Promise<never>(() => undefined));
    const { deps, post } = setup();
    const mirror = createMirror({
      sqlite: deps.sqlite,
      jobs: () => deps.registry.chatJobs,
      clientFor: () => deps.registry.aiurClientFor,
      runner: () => ({ file: vi.fn(), start: vi.fn(), cancel: vi.fn(), read: vi.fn(), message: hung }),
      blobStore: deps.blobStore,
      publish: vi.fn(),
      log: deps.log,
      sleep: async () => {},
      attempts: 2,
      requestTimeoutMs: 10,
    });
    const row = post('make the door red');
    await mirror.mirror(row.id);
    expect(hung).toHaveBeenCalledTimes(2);
    expect(hung.mock.calls.map((call) => call[2])).toEqual([row.id, row.id]);
    expect(getChatRow(deps.sqlite, row.id)?.mirrorState).toBe('failed');
  });

  it('keeps an aiur-dispatched job on its daemon even with a runner configured', async () => {
    const { mirror, runner, aiur, post } = setup(chatJob());
    aiur.message.mockResolvedValue({ request_id: 'r1' });
    const row = post('make the door red');
    await mirror.mirror(row.id);
    expect(aiur.message).toHaveBeenCalledOnce();
    expect(runner.message).not.toHaveBeenCalled();
  });
});
