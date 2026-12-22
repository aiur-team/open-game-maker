import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { TestProject } from 'vitest/node';

import { removeTestTempDir, TEMP_OWNERS } from './temp-directories.js';

declare module 'vitest' {
  export interface ProvidedContext {
    testTempRoot: string;
    testTempControlRoot: string;
  }
}

export const TEMP_PREFIXES = ['publish-', 'gm-cli-', 'gm-lib-', 'ogm-api-blobs-', 'ogm-api-games-', 'ogm-api-private-'];

// The name is random, so say which test file made it and what is still inside: that points at the late writer.
function describeLeak(root: string, name: string): string {
  const list = join(root, TEMP_OWNERS);
  const owners = existsSync(list) ? readFileSync(list, 'utf8').split('\n') : [];
  const owner = owners.find((line) => line.startsWith(`${name} `))?.slice(name.length + 1) ?? 'unknown';
  const entries = readdirSync(join(root, name), { recursive: true }).map(String).sort();
  return `${name} from ${owner}, holding ${entries.slice(0, 20).join(', ') || 'nothing'}`;
}

export default function setup(project: TestProject): void {
  const controlRoot = tmpdir();
  // Keep paths short enough for Unix-domain socket fixtures under the session root.
  const root = mkdtempSync(join(controlRoot, 't-'));
  const cleanup = () => removeTestTempDir(root);
  try {
    project.provide('testTempRoot', root);
    project.provide('testTempControlRoot', controlRoot);
    process.once('exit', cleanup);
    // Workers are stopped before onClose; check before removing the private session.
    project.vitest.onClose(() => {
      try {
        const leaks = readdirSync(root, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && TEMP_PREFIXES.some((prefix) => entry.name.startsWith(prefix)))
          .map((entry) => entry.name)
          .sort();
        if (leaks.length)
          throw new Error(
            `Temporary test directories left behind: ${leaks.map((name) => describeLeak(root, name)).join('; ')}`,
          );
      } finally {
        cleanup();
        process.off('exit', cleanup);
      }
    });
  } catch (error) {
    process.off('exit', cleanup);
    cleanup();
    throw error;
  }
}
