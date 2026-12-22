import { describe, expect, it, vi } from 'vitest';
import { createTicketTitleReader, createWorkpadReader } from '../../src/worker-progress/workpad.js';

describe('workpad reader', () => {
  it('reads the agent workpad without exposing other comments', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(
          JSON.stringify([{ body: 'A different comment' }, { body: '## Agent Workpad\n- [x] Done\n- [ ] Next' }]),
          { status: 200 },
        ),
      );
    const read = createWorkpadReader({ owner: 'owner', name: 'games' }, 'secret', fetcher);
    expect(await read('12')).toBe('## Agent Workpad\n- [x] Done\n- [ ] Next');
    expect(await read('12')).toContain('Agent Workpad');
    expect(fetcher).toHaveBeenCalledOnce();
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      'https://api.github.com/repos/owner/games/issues/12/comments?per_page=100&page=1',
    );
  });
});

describe('workpad reader, told when the ticket last changed', () => {
  it('reads a ticket again as soon as it has changed, and not before', async () => {
    let body = '## Agent Workpad\n- [ ] Next';
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response(JSON.stringify([{ body }]), { status: 200 }));
    const read = createWorkpadReader({ owner: 'owner', name: 'games' }, 'secret', fetcher);
    vi.useFakeTimers({ now: new Date('2026-12-22T09:00:00Z') });
    try {
      await read('12', undefined, '2026-12-22T08:59:00Z');
      body = '## Agent Workpad\n- [x] Next';
      vi.setSystemTime(new Date('2026-12-22T10:00:00Z'));
      expect(await read('12', undefined, '2026-12-22T08:59:00Z')).toContain('- [ ] Next');
      expect(fetcher).toHaveBeenCalledOnce();
      expect(await read('12', undefined, '2026-12-22T10:00:00Z')).toContain('- [x] Next');
    } finally {
      vi.useRealTimers();
    }
  });
  it("names GitHub's refusal, so that the log can say why a percent is missing, and waits as long as GitHub asks", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('{}', { status: 403, headers: { 'retry-after': '120' } }))
      .mockResolvedValue(new Response(JSON.stringify([{ body: '## Agent Workpad\n- [x] Done' }]), { status: 200 }));
    const read = createWorkpadReader({ owner: 'owner', name: 'games' }, 'secret', fetcher);
    vi.useFakeTimers({ now: new Date('2026-12-22T09:00:00Z') });
    try {
      const refused = { name: 'TrackerError', status: 403 };
      await expect(read('12', undefined, '2026-12-22T08:59:00Z')).rejects.toMatchObject(refused);
      vi.setSystemTime(new Date('2026-12-22T09:01:59Z'));
      await expect(read('12', undefined, '2026-12-22T08:59:00Z')).rejects.toMatchObject(refused);
      expect(fetcher).toHaveBeenCalledOnce();
      vi.setSystemTime(new Date('2026-12-22T09:02:01Z'));
      expect(await read('12', undefined, '2026-12-22T08:59:00Z')).toContain('- [x] Done');
    } finally {
      vi.useRealTimers();
    }
  });
  it('keeps the last known checklist while a newer one is late, and reads a ticket only once at a time', async () => {
    const answers: ((response: Response) => void)[] = [];
    const fetcher = vi.fn<typeof fetch>().mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
    const answer = (box: string) =>
      answers.shift()!(new Response(JSON.stringify([{ body: `## Agent Workpad\n- [${box}] Road` }]), { status: 200 }));
    const read = createWorkpadReader({ owner: 'owner', name: 'games' }, 'secret', fetcher);
    vi.useFakeTimers({ now: new Date('2026-12-22T09:00:00Z') });
    try {
      const first = expect(read('12', undefined, '2026-12-22T08:59:00Z')).rejects.toMatchObject({
        name: 'TimeoutError',
      });
      await vi.advanceTimersByTimeAsync(3_000);
      await first;
      answer(' ');
      await vi.advanceTimersByTimeAsync(0);
      expect(await read('12', undefined, '2026-12-22T08:59:00Z')).toContain('- [ ] Road');
      expect(fetcher).toHaveBeenCalledOnce();

      const polls = [1, 2].map(() => read('12', undefined, '2026-12-22T09:00:00Z'));
      await vi.advanceTimersByTimeAsync(3_000);
      for (const poll of polls) expect(await poll).toContain('- [ ] Road');
      answer('x');
      await vi.advanceTimersByTimeAsync(0);
      expect(await read('12', undefined, '2026-12-22T09:00:00Z')).toContain('- [x] Road');
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('workpad and title readers', () => {
  it('does not request a non-numeric ticket', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const read = createWorkpadReader({ owner: 'owner', name: 'games' }, 'secret', fetcher);
    expect(await read('../bad')).toBe('');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('separates workpads for the same ticket in different game repositories', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => new Response(JSON.stringify([]), { status: 200 }));
    const read = createWorkpadReader({ owner: 'owner', name: 'games' }, 'secret', fetcher);
    await read('12');
    await read('12', { owner: 'other', name: 'game' });
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(String(fetcher.mock.calls[1]?.[0])).toContain('/repos/other/game/issues/12/comments');
  });
  it('retrieves a short durable ticket title from the game repository', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockImplementation(
        async () => new Response(JSON.stringify({ title: 'Paint a forest with tall trees' }), { status: 200 }),
      );
    const read = createTicketTitleReader({ owner: 'owner', name: 'games' }, 'secret', fetcher);
    expect(await read('12', { owner: 'other', name: 'game' })).toBe('Paint a forest with');
    expect(String(fetcher.mock.calls[0]?.[0])).toContain('/repos/other/game/issues/12');
  });
});
