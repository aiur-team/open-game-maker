import { ImportRunView } from '@ogm/contracts';
import { expect, it, vi } from 'vitest';

import { createImportRunOperator } from '../../src/external-import/flow-api.js';
import { gm, tempDir } from '../helpers.js';

const id = 'imp_a1b2c3d4-1234-4234-8234-123456789abc';
const token = 'local-import-test-token';
const api = 'http://127.0.0.1:4300';
const endpoint = `${api}/internal/operator/game-imports/${id}`;
const lease = { token: 'a1b2c3d4-1234-4234-8234-123456789abc', expiresAt: '2026-12-15T20:15:00.000Z' };
const request = { upstreamUrl: 'https://github.com/example/fixture', slug: 'import-fixture', title: 'Fixture' };
const progress = {
  status: 'running',
  currentStage: 'inspect',
  source: { repository: 'example/fixture' },
  target: { repository: 'its-everdred/import-fixture', visibility: 'private' },
  blockers: [],
  receipts: [],
} as const;
const run = ImportRunView.parse({
  ...progress,
  id,
  schemaVersion: 1,
  revision: 1,
  attempt: 1,
  cancelRequested: false,
  updatedAt: '2026-12-15T20:00:00.000Z',
});

it('uses the loopback Operator API for --resume --from-api and reports its cancellation', async () => {
  const fetcher = vi.fn<typeof fetch>(async () =>
    Response.json({ request, run: { ...run, status: 'cancelled', cancelRequested: true } }),
  );
  vi.stubGlobal('fetch', fetcher);
  try {
    const result = await gm(['games', 'import', '--resume', id, '--from-api', '--state-dir', 'state', '--json'], {
      cwd: tempDir(),
      env: { OGM_API_PORT: '4300', OGM_INTERNAL_TOKEN: token },
    });
    expect(result.out).toHaveLength(1);
    expect(JSON.parse(result.out[0]!)).toMatchObject({ id, status: 'cancelled', cancelRequested: true });
    expect(result.out[0]).not.toContain(token);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(
      endpoint,
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ 'x-ogm-internal': token }),
        redirect: 'error',
      }),
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('serializes the expected revision and token for claim and receipt requests', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ run, request, lease }))
    .mockResolvedValueOnce(new Response(null, { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  try {
    const port = createImportRunOperator(id, { api, token });
    const claim = (await port.claim(0))!;
    const update = {
      revision: 1,
      leaseToken: claim.lease.token,
      progress: { ...progress, blockers: [], receipts: [] },
    };
    await expect(port.update(update)).resolves.toBeUndefined();
    expect(fetcher.mock.calls.map(([url, init]) => [url, JSON.parse(init?.body as string)])).toEqual([
      [`${endpoint}/claim`, { revision: 0 }],
      [`${endpoint}/receipts`, update],
    ]);
  } finally {
    vi.unstubAllGlobals();
  }
});
