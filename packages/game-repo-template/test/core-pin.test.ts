import { runCommand, type RunCommand } from '@ogm/core-release';
import { expect, it } from 'vitest';

import { assembleCorePin } from '../src/core-pin.js';
import { readTemplate, WORKSPACE_ROOT } from '../src/files.js';

// Whatever is on disk gets vendored under the commit's name and published inside the game repository.
it('refuses to pin a core checkout with local changes, before building it', async () => {
  const built: string[][] = [];
  const run: RunCommand = async (file, args, options) => {
    if (file === 'git' && args[0] === 'status') return { code: 0, stdout: '?? packages/sdk/notes.txt\n', stderr: '' };
    if (args.includes('build')) built.push(args);
    return runCommand(file, args, options);
  };
  const manifest = JSON.parse(readTemplate('standalone/package.json'));
  await expect(assembleCorePin({ coreRoot: WORKSPACE_ROOT, manifest, run })).rejects.toThrow(/local changes/);
  expect(built).toEqual([]);
}, 120_000);
