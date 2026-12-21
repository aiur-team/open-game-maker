import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { gm, tempDir } from './helpers.js';

afterEach(() => vi.unstubAllGlobals());

it('fails closed until the operator API says the ticket may close', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ allowed: false }))
    .mockResolvedValueOnce(Response.json({ allowed: true }))
    .mockResolvedValueOnce(new Response('', { status: 503 }));
  vi.stubGlobal('fetch', fetch);
  const args = ['review', 'close-check', 'lantern-bay', '42', 'a'.repeat(40)];
  const env = { OGM_INTERNAL_TOKEN: 'test-token-long-enough', OGM_API_PORT: '4300' };
  const blocked = await gm(args, { env });
  expect(blocked.code, blocked.err.join(' ')).toBe(1);
  expect((await gm(args, { env })).code).toBe(0);
  expect((await gm(args, { env })).code).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('requires a recording in the exact closing comment when a ticket needs real-path proof', async () => {
  const fetch = vi.fn().mockImplementation(() => Response.json({ allowed: false, proofRequired: true }));
  vi.stubGlobal('fetch', fetch);
  const args = ['review', 'close-check', 'lantern-bay', '42', 'a'.repeat(40)];
  const cwd = tempDir();
  const env = { OGM_INTERNAL_TOKEN: 'test-token-long-enough', OGM_API_PORT: '4300' };
  const comment = join(cwd, 'close.md');
  expect((await gm(args, { cwd, env })).code).toBe(1);
  writeFileSync(comment, 'Real-path proof: https://app.example/live/lantern-bay/42?scenario=title\n');
  const withComment = [...args, '--closing-comment', comment];
  expect((await gm(withComment, { cwd, env })).code).toBe(1);
  writeFileSync(comment, 'Real-path proof: https://media.example/preview-phone.mp4\n');
  const approved = await gm(withComment, { cwd, env });
  expect(approved.code).toBe(0);
  expect(approved.out).toEqual(['allowed']);
  fetch.mockImplementation(() => Response.json({ allowed: false }));
  expect((await gm(withComment, { cwd, env })).code).toBe(1);
});
