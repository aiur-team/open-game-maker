import { expect, it, vi } from 'vitest';
import { chmodSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readRepairConfig, sendRepair } from './repair.js';

const entry = { ticket: 9, decision: 'dec_ab', version: 2, message_id: 'review-media:dec_ab:2' };
const response = (body: unknown) => new Response(JSON.stringify(body), { status: 202 });

it('retries an unknown private repair with the same idempotency key', async () => {
  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response({ outcome: 'unknown' }))
    .mockResolvedValueOnce(response({ request_id: 'msg-1' }));
  await sendRepair(entry, 'http://127.0.0.1:4000', 'test-token', fetcher);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls[0]![1]?.body).toBe(fetcher.mock.calls[1]![1]?.body);
  expect(JSON.parse(fetcher.mock.calls[0]![1]?.body as string).message_id).toBe(entry.message_id);
});

it('rejects unconfirmed receipts and unsafe daemon URLs', async () => {
  const fetcher = vi.fn<typeof fetch>().mockResolvedValue(response({}));
  await expect(sendRepair(entry, 'https://example.test', 'test-token', fetcher)).rejects.toThrow(
    'Invalid repair receipt',
  );
  await expect(sendRepair(entry, 'http://example.test', 'test-token', fetcher)).rejects.toThrow('HTTPS or loopback');
  fetcher.mockResolvedValue(response({ request_id: 'msg-1', warning: 'outcome_unknown' }));
  await expect(sendRepair(entry, 'https://example.test', 'test-token', fetcher)).rejects.toThrow('outcome is unknown');
  fetcher.mockImplementation(async () => response({ request_id: 'msg-1', outcome: 'unknown' }));
  await expect(sendRepair(entry, 'https://example.test', 'test-token', fetcher)).rejects.toThrow('outcome is unknown');
});

it('reads a private env file and refuses public modes and symlinks', () => {
  const root = mkdtempSync(join(tmpdir(), 'review-repair-config-'));
  try {
    const path = join(root, 'repair.env');
    writeFileSync(path, 'OGM_REVIEW_REPAIR_URL=http://127.0.0.1:4000\nOGM_REVIEW_REPAIR_TOKEN=test-token\n', {
      mode: 0o600,
    });
    expect(readRepairConfig(path)).toEqual({ url: 'http://127.0.0.1:4000', token: 'test-token' });
    chmodSync(path, 0o644);
    expect(() => readRepairConfig(path)).toThrow('Unsafe repair config');
    chmodSync(path, 0o600);
    const link = join(root, 'link.env');
    symlinkSync(path, link);
    expect(() => readRepairConfig(link)).toThrow();
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
