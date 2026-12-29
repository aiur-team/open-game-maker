import { readFileSync } from 'node:fs';

/** The core commit (sha12) a built manifest names as its sdk (`0.0.0-core.<sha12>`, or `<pre>.core.<sha12>`
 * for a prerelease: packages/core-release/src/version.ts), if any. */
export function coreOf(manifestFile: string): string | undefined {
  try {
    const sdk = (JSON.parse(readFileSync(manifestFile, 'utf8')) as { sdk?: unknown }).sdk;
    const match = typeof sdk === 'string' ? /[-.]core\.(?:g(?=0\d{11}$))?([0-9a-f]{12})$/.exec(sdk) : null;
    return match?.[1];
  } catch {
    return undefined;
  }
}
