import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { newGameStarterDirectory, readNewGameStarter } from '@ogm/game-repo-template';
import { corePinDirectory, corePinRecord, readCorePinRecord } from '@ogm/game-repo-template/core-pin-record';
import { beforeEach, expect, it, vi } from 'vitest';

import { gm, tempDir } from './helpers.js';

const build = vi.hoisted(() => vi.fn());
vi.mock('@ogm/game-repo-template/new-game-build', () => ({ buildNewGameStarter: build }));

const sha = 'a1b2'.repeat(10);
const vendor = [
  { path: 'vendor/core.json', content: new Uint8Array([123, 125]) },
  { path: 'vendor/core/a1b2a1b2a1b2/gm-sdk.tgz', content: new Uint8Array([1, 2]) },
];
const record = corePinRecord(sha, vendor);
const template = { files: [], shared: { manifest: '{}', tsconfig: '{}' } };
beforeEach(() => {
  build.mockReset().mockResolvedValue({ starter: { sha, template, manifest: '{}', lock: '', vendor }, record });
});

it('records the pin and stores the starter New Game reads', async () => {
  const home = tempDir('new-game-starter-');
  const result = await gm(['games', 'new-game-starter', '--template', 'game-3d@1'], { home });
  expect(result).toMatchObject({ code: 0, err: [] });
  expect(build).toHaveBeenCalledWith({ templateRef: 'game-3d@1', scratch: expect.any(String) as string });
  expect(readCorePinRecord(corePinDirectory(home), record.key)).toEqual(record.record);
  expect((await readNewGameStarter(newGameStarterDirectory(home, 'game-3d@1'))).sha).toBe(sha);
  expect(readdirSync(join(home, '.local/state/ogm/core-pins'))).toEqual([]);
});

it('keeps nothing of a build that failed, and knows only the two templates', async () => {
  const home = tempDir('new-game-starter-');
  build.mockRejectedValue(new Error('core is not on core main'));
  const failed = await gm(['games', 'new-game-starter'], { home });
  expect(failed.code).toBe(1);
  expect(failed.err.join('\n')).toContain('no starter prepared: core is not on core main');
  expect(existsSync(join(home, '.config'))).toBe(false);
  build.mockClear();
  expect((await gm(['games', 'new-game-starter', '--template', 'game-multiplayer@1'], { home })).code).toBe(2);
  expect(build).not.toHaveBeenCalled();
});
