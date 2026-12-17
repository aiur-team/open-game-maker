// @vitest-environment node
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { expect, it } from 'vitest';

it('reports the API boot log and stops before tests when the server exits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ogm-api-startup-'));
  // A 403 looks ready to Playwright's URL check but must not bypass the API's own signal.
  const reservation = createServer((_request, response) => response.writeHead(403).end());
  try {
    await new Promise<void>((resolve, reject) => reservation.once('error', reject).listen(0, '127.0.0.1', resolve));
    const address = reservation.address();
    if (!address || typeof address === 'string') throw new Error('Could not reserve an API port');

    await writeFile(
      join(dir, 'pnpm'),
      '#!/bin/sh\ncase "$*" in *"@ogm/api exec tsx"*) echo API_BOOT_STDOUT; echo API_BOOT_STDERR >&2;; esac\nexit 23\n',
      { mode: 0o755 },
    );
    // The fake pnpm fails only the API boot command; Playwright itself is real.
    // eslint-disable-next-line no-restricted-properties
    const testEnvironment = process.env;
    const child = spawn(
      process.execPath,
      [
        'node_modules/@playwright/test/cli.js',
        'test',
        'e2e/api-readiness.spec.ts',
        '--project=desktop',
        '--workers=1',
        '--output',
        join(dir, 'results'),
      ],
      {
        env: {
          ...testEnvironment,
          PATH: `${dir}:${testEnvironment.PATH}`,
          OGM_API_PORT: String(address.port),
          OGM_WEB_E2E_SHARD: '',
        },
      },
    );
    let output = '';
    child.stdout.on('data', (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (output += chunk.toString()));
    const status = await new Promise<number | null>((resolve, reject) =>
      child.once('error', reject).once('close', resolve),
    );
    expect(status).not.toBe(0);
    expect(output).toContain('[WebServer] API_BOOT_STDOUT');
    expect(output).toContain('[WebServer] API_BOOT_STDERR');
    expect(output).not.toMatch(/Running \d+ tests?/);
  } finally {
    if (reservation.listening)
      await new Promise<void>((resolve, reject) => reservation.close((error) => (error ? reject(error) : resolve())));
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);
