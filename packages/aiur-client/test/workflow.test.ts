import { describe, expect, it, vi } from 'vitest';

import { AiurHttpError, createAiurClient } from '../src/index.js';

const daemon = { baseUrl: 'http://127.0.0.1:4000', token: 'read-token' };
const workflow = {
  ticket: { identifier: '42', title: 'Forest road', url: 'https://github.com/fixture/shared/issues/42' },
  definition: {
    id: 'request-ladder',
    stages: [
      { id: 'mock', lane: 'request', needs: [], work: 'Internal prompt' },
      { id: 'mock_review', lane: 'request', needs: ['mock'], gate: { question: 'Internal prompt' } },
    ],
  },
  current: { mock: 'attempt-1', mock_review: 'attempt-2' },
  attempts: [
    { id: 'attempt-1', stage: 'mock', lane: 'request', status: 'completed', round: 1, output: 'secret output' },
    { id: 'attempt-2', stage: 'mock_review', lane: 'request', status: 'waiting', round: 1, command_id: 'dec_1' },
  ],
  skipped: [],
  reviewers: { mock_review: 'requester' },
  request_context: [{ body: 'private internal comment' }],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('workflow instance', () => {
  it('reads one repository-scoped instance and excludes internal prompt, output and context', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ data: workflow }));
    const signal = new AbortController().signal;
    const result = await createAiurClient(daemon, fetchImpl).workflow('42', 'fixture/shared', signal);
    expect(fetchImpl.mock.calls[0]![0]).toBe(
      'http://127.0.0.1:4000/api/v1/workflows/instances/42?project=fixture%2Fshared',
    );
    expect(new Headers(fetchImpl.mock.calls[0]![1]?.headers).get('authorization')).toBe('Bearer read-token');
    expect(fetchImpl.mock.calls[0]![1]?.signal).toBe(signal);
    expect(result?.current).toEqual(workflow.current);
    expect(JSON.stringify(result)).not.toMatch(/secret|prompt|private/);
  });

  it('distinguishes an absent instance from an unavailable endpoint', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ error: { code: 'workflow_not_found' } }, 404))
      .mockResolvedValueOnce(json({ error: { code: 'not_found' } }, 404));
    const client = createAiurClient(daemon, fetchImpl);
    expect(await client.workflow('42', 'fixture/shared')).toBeNull();
    await expect(client.workflow('42', 'fixture/shared')).rejects.toBeInstanceOf(AiurHttpError);
  });
});
