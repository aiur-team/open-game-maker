import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { testTempDir } from '../../../scripts/test/temp-directories.js';
import { command } from '../src/commands/preview/index.js';
import type { GmContext } from '../src/command.js';

it('refuses overlay previews from both package and repository root before using upload credentials', async () => {
  const checkout = testTempDir('preview-overlay-');
  const overlay = join(checkout, 'ogm');
  mkdirSync(overlay);
  mkdirSync(join(checkout, '.gm/context'), { recursive: true });
  execFileSync('git', ['init', '-q'], { cwd: checkout });
  writeFileSync(join(overlay, 'gm.manifest.json'), '{}');
  writeFileSync(join(overlay, 'package.json'), JSON.stringify({ scripts: { build: 'touch ran-unisolated' } }));
  // If preview reads credentials or reaches build dispatch, it would fail differently or run the script.
  writeFileSync(join(checkout, '.gm/context/preview.json'), 'invalid JSON');
  for (const cwd of [checkout, overlay]) {
    await expect(command.run({ cwd, env: {} } as GmContext, [], { ticket: '42' })).rejects.toThrow(
      'gm preview does not support OGM overlay games',
    );
  }
  expect(existsSync(join(overlay, 'ran-unisolated'))).toBe(false);
});
