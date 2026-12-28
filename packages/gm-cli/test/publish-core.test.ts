import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { coreOf } from '../src/publish-core.js';

const dirs: string[] = [];
function manifest(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), 'gm-publish-core-'));
  dirs.push(dir);
  const file = join(dir, 'manifest.json');
  writeFileSync(file, body);
  return file;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/* gm publish names the core a build was made with in its summary line. */
describe('coreOf', () => {
  it('reads the core commit from a core release sdk', () => {
    expect(coreOf(manifest(JSON.stringify({ sdk: '0.0.0-core.ae5d36c8bf50' })))).toBe('ae5d36c8bf50');
    expect(coreOf(manifest(JSON.stringify({ sdk: '1.2.3-beta.1.core.ae5d36c8bf50' })))).toBe('ae5d36c8bf50');
  });

  it('reads the commit id behind the letter of an all-digit one', () => {
    expect(coreOf(manifest(JSON.stringify({ sdk: '0.0.0-core.g004297766747' })))).toBe('004297766747');
  });

  it('names no core for an open, explicit, missing or unreadable sdk', () => {
    expect(coreOf(manifest(JSON.stringify({ sdk: '*' })))).toBeUndefined();
    expect(coreOf(manifest(JSON.stringify({ sdk: '^1.0.0' })))).toBeUndefined();
    expect(coreOf(manifest('{}'))).toBeUndefined();
    expect(coreOf(manifest('not json'))).toBeUndefined();
    expect(coreOf(join(tmpdir(), 'gm-publish-core-missing', 'manifest.json'))).toBeUndefined();
  });
});
