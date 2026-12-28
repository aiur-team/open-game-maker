import { fileURLToPath } from 'node:url';

import { run as gm, type RunOptions } from '../../../../../packages/gm-cli/src/cli.js';

// `gm` with only the commands these tests run (the folders beside this file). gm-cli's source has no command index, so
// its default directory imports every command (190 files) on first use, which ran past the time limit on a busy runner.
const commandsDir = fileURLToPath(new URL('./', import.meta.url));

export const run = (argv: string[], options: RunOptions) => gm(argv, { ...options, commandsDir });
