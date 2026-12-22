import { expect, it, vi } from 'vitest';
import { ApiError } from './client';
import { forgetRefusals, pollWithAccess } from './poll-access';

it('suppresses refused endpoints for one session but lets a new session retry', async () => {
  const request = vi.fn().mockRejectedValueOnce(new ApiError(403, null)).mockResolvedValue('ok');
  await expect(pollWithAccess('session-a', '/jobs', request)).rejects.toMatchObject({ status: 403 });
  await expect(pollWithAccess('session-a', '/jobs', request)).rejects.toMatchObject({ status: 403 });
  expect(request).toHaveBeenCalledTimes(1);
  await expect(pollWithAccess('session-b', '/jobs', request)).resolves.toBe('ok');
  expect(request).toHaveBeenCalledTimes(2);
});

it('retries transient errors and does not suppress another endpoint', async () => {
  const failed = vi.fn().mockRejectedValueOnce(new ApiError(503, null)).mockResolvedValue('ok');
  await expect(pollWithAccess('session-c', '/jobs', failed)).rejects.toMatchObject({ status: 503 });
  await expect(pollWithAccess('session-c', '/jobs', failed)).resolves.toBe('ok');
  await expect(
    pollWithAccess('session-d', '/jobs', () => Promise.reject(new ApiError(401, null))),
  ).rejects.toMatchObject({ status: 401 });
  const other = vi.fn().mockResolvedValue('other');
  await expect(pollWithAccess('session-d', '/me/commands', other)).resolves.toBe('other');
});

it('asks again in the same session once its sign-in was confirmed in place', async () => {
  const request = vi.fn().mockRejectedValueOnce(new ApiError(401, null)).mockResolvedValue('ok');
  await expect(pollWithAccess('session-e', '/jobs', request)).rejects.toMatchObject({ status: 401 });
  forgetRefusals();
  await expect(pollWithAccess('session-e', '/jobs', request)).resolves.toBe('ok');
});

it('does not remember a refusal that was already on its way when the sign-in was confirmed', async () => {
  let refuse!: (error: ApiError) => void;
  const request = vi
    .fn()
    .mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)))
    .mockResolvedValue('ok');
  const early = pollWithAccess('session-f', '/jobs', request);
  forgetRefusals();
  refuse(new ApiError(401, null));
  await expect(early).rejects.toMatchObject({ status: 401 });
  await expect(pollWithAccess('session-f', '/jobs', request)).resolves.toBe('ok');
});
