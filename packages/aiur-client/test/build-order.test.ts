import { describe, expect, it, vi } from 'vitest';

import { createAiurClient } from '../src/index.js';

const daemon = { baseUrl: 'http://127.0.0.1:4000', token: 'daemon', supervisorToken: 'supervisor' };
const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe('scoped build order', () => {
  it('reads feature keys from the authoritative registry with a read-only control call', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      response({
        contract: 'aiur.control.result',
        contract_version: 1,
        instance_id: 'test',
        build: {},
        elapsed_ms: 0,
        output: '{"features":[{"key":"roads"}]}',
      }),
    );
    await expect(createAiurClient(daemon, fetchImpl).buildOrderFeatures()).resolves.toEqual(['roads']);
    expect(JSON.parse(String(fetchImpl.mock.calls[0]![1]?.body))).toMatchObject({
      expression: 'Aiur.AgentControlCLI.feature(op: :show, json: true)',
      max_scope: 'read',
    });
  });
  it('mints a short-lived grant and reads with that grant instead of the supervisor credential', async () => {
    const document = { contract: 'aiur.build_order', contract_version: 1, tickets: [] };
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response({ token: 'grant' }))
      .mockResolvedValueOnce(response(document));
    const signal = new AbortController().signal;
    const client = createAiurClient(daemon, fetchImpl);

    await expect(client.scopedBuildOrder('creator-1', { kind: 'feature', key: 'game' }, signal)).resolves.toEqual(
      document,
    );
    const [mintUrl, mint] = fetchImpl.mock.calls[0]!;
    expect(mintUrl).toBe('http://127.0.0.1:4000/api/v1/build-order/scope');
    expect(new Headers(mint?.headers).get('authorization')).toBe('Bearer supervisor');
    expect(JSON.parse(String(mint?.body))).toEqual({
      principal: 'creator-1',
      build_order: { kind: 'feature', key: 'game' },
      expires_in: 60,
    });
    const [readUrl, read] = fetchImpl.mock.calls[1]!;
    expect(readUrl).toBe('http://127.0.0.1:4000/api/v1/build-order/embed');
    expect(new Headers(read?.headers).get('authorization')).toBe('Bearer grant');
    expect(mint?.signal).toBe(signal);
    expect(read?.signal).toBe(signal);
  });

  it('fails closed when the grant is refused or the document is invalid', async () => {
    const refused = vi.fn<typeof fetch>().mockResolvedValue(response({ error: 'forbidden' }, 403));
    await expect(
      createAiurClient(daemon, refused).scopedBuildOrder('creator', { kind: 'epic', key: 'game' }),
    ).rejects.toThrow();
    expect(refused).toHaveBeenCalledTimes(1);
    const invalid = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response({ token: 'grant' }))
      .mockResolvedValueOnce(response({ contract: 'other', contract_version: 1 }));
    await expect(
      createAiurClient(daemon, invalid).scopedBuildOrder('creator', { kind: 'epic', key: 'game' }),
    ).rejects.toThrow('aiur_build_order_invalid');
  });
});

describe('build activity', () => {
  it('grants only the named members and reads with the grant, in that repository', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(response({ token: 'grant' }))
      .mockResolvedValueOnce(response({ rows: [] }));
    await createAiurClient(daemon, fetchImpl).buildActivity(
      'creator-1',
      { repository: 'owner/repo', members: ['10'] },
      { resource: 'history', cursor: 'next' },
    );
    const [mintUrl, mint] = fetchImpl.mock.calls[0]!;
    expect(mintUrl).toBe('http://127.0.0.1:4000/api/v1/build-activity/grants?project=owner%2Frepo');
    expect(new Headers(mint?.headers).get('authorization')).toBe('Bearer supervisor');
    expect(JSON.parse(String(mint?.body))).toEqual({
      principal: 'creator-1',
      repository: 'owner/repo',
      members: ['10'],
      expires_in: 60,
    });
    const [readUrl, read] = fetchImpl.mock.calls[1]!;
    expect(readUrl).toBe('http://127.0.0.1:4000/api/v1/build-activity/history?cursor=next&project=owner%2Frepo');
    expect(new Headers(read?.headers).get('authorization')).toBe('Bearer grant');
  });
});
