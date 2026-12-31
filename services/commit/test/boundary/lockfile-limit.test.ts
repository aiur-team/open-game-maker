import { createHash } from 'node:crypto';
import { expect, it } from 'vitest';
import { stringify } from 'yaml';
import { withVerifiedLockfile } from '../../src/boundary/vendored-pins.js';
import { evaluateBoundary } from '../../src/boundary/evaluate.js';
import { buildInlineTreeInput } from '../../src/boundary/inputs.js';

const integrity = `sha512-${createHash('sha512').update('package').digest('base64')}`;
/* A registry that confirms every package. */
const registry = (async (url: string) => {
  const [name, version] = url.split('/').slice(-2);
  return Response.json({ name: decodeURIComponent(name!), version, dist: { integrity } });
}) as typeof fetch;

async function check(count: number) {
  const packages = Object.fromEntries(
    Array.from({ length: count }, (_, index) => [`example-${index}@1.0.0`, { resolution: { integrity } }]),
  );
  const content = stringify({ packages });
  const tree = buildInlineTreeInput({
    files: [{ path: 'pnpm-lock.yaml', content }],
    visibility: 'public',
    actor: 'platform',
    blocklist: new Set(),
    profileNames: [],
  });
  const input = await withVerifiedLockfile({ ...tree, gamePath: '' }, registry);
  return { input, verdict: evaluateBoundary(input) };
}

it('verifies a game with 2,000 packages', async () => {
  const { input } = await check(2_000);
  expect(input.scopedRootLockfile).toBe(true);
  expect(input.lockfilePackagesOverLimit).toBeUndefined();
});

it('looks up 512 packages and more without refusing', async () => {
  expect((await check(513)).input.scopedRootLockfile).toBe(true);
});

it('names the limit and the package count of a lockfile just over it', async () => {
  const { verdict } = await check(2_001);
  expect(verdict.allowed).toBe(false);
  expect(verdict.reasons[0]).toEqual({
    code: 'size',
    path: 'pnpm-lock.yaml',
    detail: 'the game has 2001 packages in its lockfile; the limit is 2000',
  });
});
