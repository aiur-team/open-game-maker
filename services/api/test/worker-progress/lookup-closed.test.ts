import { describe, expect, it, vi } from 'vitest';
import { createTicketLookup } from '../../src/worker-progress/lookup.js';

const repo = { owner: 'fixture', name: 'game' };
const closed = { state: 'closed', title: 'Finished', labels: [], closed_at: '2026-12-16T12:00:00Z' };

describe('explicit closed-ticket lookup', () => {
  it('coalesces mixed callers while keeping closed issues out of the ordinary open-only result', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(closed), { headers: { etag: '"closed"' } }))
      .mockResolvedValueOnce(new Response(null, { status: 304 }));
    const read = createTicketLookup('token', fetcher);
    const [ordinary, withClosed] = await Promise.all([read(repo, '12'), read(repo, '12', { includeClosed: true })]);
    expect(ordinary).toBeNull();
    expect(withClosed).toMatchObject({ ticket: '12', closedAt: closed.closed_at });
    expect(fetcher).toHaveBeenCalledOnce();
    expect(await read(repo, '12')).toBeNull();
    expect(await read(repo, '12', { includeClosed: true })).toEqual(withClosed);
    expect(await read(repo, '12', { includeClosed: true, fresh: true })).toEqual(withClosed);
    expect(new Headers(fetcher.mock.calls[1]?.[1]?.headers).get('if-none-match')).toBe('"closed"');
  });

  it.each([
    { ...closed, closed_at: null },
    { ...closed, closed_at: 'not-a-time' },
    { ...closed, closed_at: '2026-02-30T12:00:00Z' },
    { ...closed, pull_request: {} },
  ])('does not treat malformed or pull-request data as a closed issue', async (body) => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(closed)))
      .mockResolvedValueOnce(new Response(JSON.stringify(body)));
    const read = createTicketLookup('token', fetcher);
    expect(await read(repo, '11', { includeClosed: true })).toMatchObject({ ticket: '11', closedAt: closed.closed_at });
    expect(await read(repo, '12', { includeClosed: true })).toBeNull();
  });

  it('does not infer closure when GitHub does not return an issue', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(JSON.stringify(closed)))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));
    const read = createTicketLookup('token', fetcher);
    expect(await read(repo, '11', { includeClosed: true })).toMatchObject({ ticket: '11', closedAt: closed.closed_at });
    await expect(read(repo, '12', { includeClosed: true })).rejects.toThrow('Ticket lookup failed (404)');
  });
});
