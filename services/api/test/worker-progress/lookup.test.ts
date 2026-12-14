import { describe, expect, it, vi } from 'vitest';
import { createTicketLookup } from '../../src/worker-progress/lookup.js';

describe('new ticket lookup', () => {
  it('coalesces reads and retains the authoritative game labels', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(JSON.stringify({ state: 'open', title: 'A live ticket', labels: [{ name: 'game:forest' }] })),
      );
    const read = createTicketLookup('token', fetcher);
    const repo = { owner: 'owner', name: 'shared' };
    const [first, second] = await Promise.all([read(repo, '12'), read(repo, '12')]);
    expect(first).toMatchObject({ ticket: '12', labels: ['game:forest'] });
    expect(second).toEqual(first);
    expect(fetcher).toHaveBeenCalledOnce();
  });

  it('revalidates live ticket state with the authenticated response ETag', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: 'open', title: 'Live', labels: [{ name: 'game:forest' }] }), {
          headers: { etag: 'W/"open"' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: 'closed', title: 'Live', labels: [] }), {
          headers: { etag: 'W/"closed"' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 304 }))
      .mockResolvedValueOnce(new Response(null, { status: 403 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ state: 'open', title: 'Live', labels: [{ name: 'game:forest' }] })),
      )
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const read = createTicketLookup('token', fetcher);
    const repo = { owner: 'owner', name: 'shared' };
    const open = await read(repo, '12');
    expect(open).toMatchObject({ ticket: '12', labels: ['game:forest'] });
    expect(await read(repo, '12')).toEqual(open);
    expect(await read(repo, '12', { fresh: true })).toEqual(open);
    expect(await read(repo, '12', { fresh: true })).toBeNull();
    expect(await read(repo, '12', { fresh: true })).toBeNull();
    const headers = fetcher.mock.calls.map(([, request]) => new Headers(request?.headers));
    expect(headers.map((header) => header.get('authorization'))).toEqual(Array(4).fill('token token'));
    expect(headers.map((header) => header.get('if-none-match'))).toEqual([null, 'W/"open"', 'W/"open"', 'W/"closed"']);

    await expect(read(repo, '12', { fresh: true })).rejects.toThrow('Ticket lookup failed (403)');
    expect(await read(repo, '13')).toMatchObject({ ticket: '13' });
    await expect(read(repo, '13', { fresh: true })).rejects.toThrow('Ticket lookup failed (304)');
  });
});
