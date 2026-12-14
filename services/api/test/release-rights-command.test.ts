import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ access: vi.fn(), execFile: vi.fn() }));
vi.mock('node:fs/promises', () => ({ access: mocks.access }));
vi.mock('node:child_process', () => ({ execFile: mocks.execFile }));

import { checkPublishRights, gmBin } from '../src/releases/rights.js';

describe('default publish rights runner', () => {
  it('runs the checkout CLI through node in the artifact directory', async () => {
    mocks.access.mockResolvedValue(undefined);
    mocks.execFile.mockImplementation((_file, _args, _options, callback) => callback(null, '', ''));
    await expect(checkPublishRights('/artifact', 'private')).resolves.toEqual([]);
    expect(mocks.access).toHaveBeenCalledWith(gmBin);
    expect(mocks.execFile).toHaveBeenCalledWith(
      process.execPath,
      [gmBin, 'check', 'assets', '--publish', '--artifact', '--repo-visibility', 'private', '--json'],
      expect.objectContaining({ cwd: '/artifact' }),
      expect.any(Function),
    );
  });
});
