import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';

import { evaluateBoundary } from '../../src/boundary/evaluate.js';
import { piiRule } from '../../src/boundary/rules/pii.js';
import { secretRule } from '../../src/boundary/rules/secret.js';
import type { BoundaryFile, BoundaryInput } from '../../src/boundary/types.js';

const gamePath = 'games/example';
const token = 'aB3dE5gH7jK9mN2pQ4rS6tV8xY0z+/=_';

function file(path: string, content: string): BoundaryFile {
  return {
    path: `${gamePath}/${path}`,
    content,
    sha256: createHash('sha256').update(content).digest('hex'),
    bytes: Buffer.byteLength(content),
    binary: false,
    status: 'added',
  };
}

function input(...files: BoundaryFile[]): BoundaryInput {
  return {
    mode: 'tree',
    actor: 'agent',
    visibility: 'private',
    draft: false,
    files,
    lockfile: null,
    blocklist: new Set(),
    profileNames: [],
    gamePath,
  };
}

it('accepts generated asset IDs and hashes in locks and manifests while scanning adjacent values', () => {
  const id = 't3:example/mini/752x560/background-character-1';
  const hash = createHash('sha256').update('test asset').digest('hex');
  const lock = file('assets.lock.json', `{"id":"${id}","sha256":"${hash}"}`);
  const manifest = file('public/assets/manifest.json', `{"assets":{"${id}":{}}}`);
  expect(secretRule(input(lock, manifest))).toEqual([]);

  const withToken = file('assets.lock.json', `{"id":"${id}","sha256":"${hash}","key":"${token}"}`);
  expect(secretRule(input(withToken))).toEqual([
    { code: 'secret', path: lock.path, detail: 'high-entropy string at line 1' },
  ]);
});

it('accepts commit-pinned GitHub URLs in credits and still checks their query strings', () => {
  const sha = createHash('sha1').update('test revision').digest('hex');
  const url = `https://github.com/Example-Owner/example-yaml-library/blob/${sha}/LICENSE`;
  const credits = file('CREDITS.md', `- [Example library](${url})`);
  expect(secretRule(input(credits))).toEqual([]);
  expect(secretRule(input(file('code-credits.json', `{"url":"${url}"}`)))).toEqual([]);
  expect(secretRule(input(file('docs/setup.md', `${url}?auth=${token}`)))).toEqual([
    { code: 'secret', path: `${gamePath}/docs/setup.md`, detail: 'high-entropy string at line 1' },
  ]);
});

it('accepts contacts in verified upstream license copies only', () => {
  const license = file('public/licenses/butano/butano.txt', 'Example author <author@example.org>');
  const verified = { ...license, sha256: '778e09f3efa10c25037a5cd3e50db24a0f795239dce439266d0234cedf9225d9' };
  const elsewhere = { ...verified, path: `${gamePath}/docs/credits.md` };
  expect(piiRule(input(verified))).toEqual([]);
  expect(piiRule(input(license, elsewhere))).toEqual(
    [license.path, elsewhere.path].map((path) => ({
      code: 'pii',
      path,
      detail: 'personal information (email address) at line 1',
    })),
  );
});

it('accepts a shell dimension list and still catches a phone number on the same line', () => {
  const loop = 'for width in 400 800 1200 1752; do';
  expect(piiRule(input(file('display/prepare-art.sh', loop)))).toEqual([]);
  expect(piiRule(input(file('display/prepare-art.sh', `${loop} # +1 (415) 555-1212`)))).toEqual([
    {
      code: 'pii',
      path: `${gamePath}/display/prepare-art.sh`,
      detail: 'personal information (phone number) at line 1',
    },
  ]);
});

it('reports every finding in the release tree', () => {
  const source = file('src/config.ts', Array.from({ length: 60 }, () => `const key = '${token}';`).join('\n'));
  const release = evaluateBoundary({ ...input(source), reportAllFindings: true }, [secretRule]);
  expect(release.reasons).toHaveLength(60);
  expect(release.reasons.at(-1)?.detail).toBe('high-entropy string at line 60');
  expect(evaluateBoundary(input(source), [secretRule]).reasons.at(-1)?.detail).toBe('… and 10 more');
});
