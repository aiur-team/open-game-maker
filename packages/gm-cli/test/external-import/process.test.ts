import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { buildSync } from 'esbuild';
import { expect, it, vi } from 'vitest';

import { tempDir } from '../helpers.js';

it.each(['SIGINT', 'SIGTERM'] as const)('stops a detached recipe when the CLI receives %s', async (signal) => {
  const root = tempDir('ogm-import-signal-');
  const ready = join(root, 'ready');
  const late = join(root, 'late');
  const bundle = join(root, 'process.mjs');
  const built = buildSync({
    entryPoints: [fileURLToPath(new URL('../../src/external-import/process.ts', import.meta.url))],
    bundle: true,
    platform: 'node',
    format: 'esm',
    write: false,
  });
  writeFileSync(bundle, built.outputFiles[0]!.text);
  const recipe = `const fs=require('fs'); fs.writeFileSync(${JSON.stringify(ready)},String(process.pid));
process.on('SIGTERM',()=>{}); setTimeout(()=>fs.writeFileSync(${JSON.stringify(late)},'late'),1500);`;
  const runner = `import {runRecipeStep} from ${JSON.stringify(pathToFileURL(bundle).href)};
try { await runRecipeStep(process.execPath,['-e',${JSON.stringify(recipe)}],process.cwd(),process.env,5000,'build',0); }
catch (error) { console.error(error.message); process.exitCode=1; }`;
  const parent = spawn(process.execPath, ['--input-type=module', '-e', runner], { cwd: root, stdio: 'ignore' });
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) =>
    parent.once('close', (code, signal) => resolve({ code, signal })),
  );
  let recipePid: number | undefined;
  try {
    await vi.waitFor(() => expect(existsSync(ready)).toBe(true));
    recipePid = Number(readFileSync(ready, 'utf8'));
    parent.kill(signal);
    const result = await closed;
    await new Promise((resolve) => setTimeout(resolve, 1700));
    expect(result).toEqual({ code: 1, signal: null });
    expect(existsSync(late)).toBe(false);
  } finally {
    if (parent.exitCode === null && parent.signalCode === null) parent.kill('SIGKILL');
    if (recipePid) {
      try {
        process.kill(-recipePid, 'SIGKILL');
      } catch {
        /* already stopped */
      }
    }
  }
});
