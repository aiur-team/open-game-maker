import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import type { AssetProvenanceReceipt, AssetsLock } from '@ogm/contracts';

import { preparedLibrary, SYNTY, useOrc, WALL } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const TOKEN = 'art/ui/token.png';
const TORCH_PIN = 'b296e3c8c0b10bc9f095e766fb8c9071b5468a17c909808707bef46f2e8210f6';
const COLORMAP = 'Models/GLB format/Textures/colormap.png';
const COLORMAP_PIN = 'bc492d755caf9e64924447f065681be0d5438a33cd0acddc72f3d00fd75893be';

async function setup() {
  const cwd = tempDir();
  const root = preparedLibrary();
  await useOrc(cwd, root);
  const blobs = tempDir('gm-blobs-');
  const env = { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: blobs };
  mkdirSync(join(cwd, 'art/ui'), { recursive: true });
  writeFileSync(join(cwd, TOKEN), 'token-bytes');
  return { cwd, env, blobs };
}

function receipt(overrides: Partial<AssetProvenanceReceipt> = {}): AssetProvenanceReceipt {
  return {
    schema: 'ogm.asset-provenance/1',
    kind: 'generated',
    producer: { type: 'skill', name: 'gm-image-mock' },
    ai_generated: true,
    prompt: { status: 'recorded', ref: 'mock-receipt:token-0001' },
    output: { kind: 'ui', path: TOKEN, sha256: sha('token-bytes') },
    inputs: [],
    lineage: 'complete',
    ...overrides,
  };
}

function writeReceipt(value: AssetProvenanceReceipt): string {
  const file = join(tempDir('gm-receipt-'), 'receipt.json');
  writeFileSync(file, JSON.stringify(value));
  return file;
}

const lockText = (cwd: string) => readFileSync(join(cwd, 'assets.lock.json'), 'utf8');
const entry = (cwd: string, id = 't3:g1/art/ui/token') =>
  (JSON.parse(lockText(cwd)) as AssetsLock).assets.find((asset) => asset.id === id);

function register(cwd: string, env: Record<string, string>, file: string, ...extra: string[]) {
  return gm(['assets', 'register', TOKEN, '--receipt', file, '--game', 'g1', ...extra], { cwd, env });
}

describe('gm assets register --receipt records agent-made provenance (#3214)', () => {
  // Worked example: an approved model-generated original defaults to MIT and stays privately delivered.
  it('registers an original as a defaulted MIT game-owned file with private delivery', async () => {
    const { cwd, env } = await setup();
    const result = await register(cwd, env, writeReceipt(receipt()), '--vendored');

    expect(result.err).toEqual([]);
    expect(result.code).toBe(0);
    expect(readFileSync(join(cwd, TOKEN), 'utf8')).toBe('token-bytes');
    const registered = entry(cwd)!;
    expect(registered).toMatchObject({
      source: 'vendored',
      path: TOKEN,
      sha256: sha('token-bytes'),
      license: 'MIT',
      rights: { audience: 'private', redistribution: 'free' },
      meta: { generation: { method: 'ai', tool: 'gm-image-mock' } },
      provenance: { license_source: 'default', status: 'asserted' },
    });
    expect(registered.rights.uses).toContain('in-game');
    expect(registered.derived_from).toBeUndefined();
    expect(registered.provenance?.receipt.prompt).toEqual({ status: 'recorded', ref: 'mock-receipt:token-0001' });
    expect(readFileSync(join(cwd, 'CREDITS.md'), 'utf8')).toContain('## MIT');
    expect((JSON.parse(lockText(cwd)) as AssetsLock).minor).toBe(9);
  });

  it('keeps a supported explicit licence and refuses an unknown one before writing', async () => {
    const { cwd, env } = await setup();
    const before = lockText(cwd);
    const unknown = await register(cwd, env, writeReceipt(receipt()), '--license', 'Made-Up-1.0', '--vendored');
    expect(unknown.code).toBe(2);
    expect(lockText(cwd)).toBe(before);

    expect((await register(cwd, env, writeReceipt(receipt()), '--license', 'CC0-1.0', '--vendored')).code).toBe(0);
    expect(entry(cwd)).toMatchObject({ license: 'CC0-1.0', provenance: { license_source: 'explicit' } });
  });

  it('carries the restrictions of a verified private-only source onto a recolour', async () => {
    const { cwd, env } = await setup();
    const recolour = receipt({
      kind: 'derivative',
      ai_generated: false,
      prompt: { status: 'not-applicable' },
      inputs: [{ role: 'contributing', id: SYNTY, pin: TORCH_PIN }],
    });
    const vendored = await register(cwd, env, writeReceipt(recolour), '--vendored');
    expect(vendored.code).toBe(2);
    expect(vendored.err.join('\n')).toContain('cannot be vendored');

    expect((await register(cwd, env, writeReceipt(recolour))).code).toBe(0);
    expect(existsSync(join(cwd, TOKEN))).toBe(false);
    expect(entry(cwd)).toMatchObject({
      source: 'blob',
      license: 'LicenseRef-synty-personal',
      rights: { audience: 'private', redistribution: 'in-build' },
      derived_from: [SYNTY],
      provenance: { license_source: 'inherited', status: 'asserted' },
    });
  });

  it.each([
    ['a missing pin', [{ role: 'contributing' as const, id: WALL }], 'has no pin'],
    [
      'an unknown material input',
      [{ role: 'contributing' as const, id: 't1:kenney-mini-dungeon/ghost@2.0', pin: COLORMAP_PIN }],
      'not a usable card',
    ],
  ])('records %s as unresolved, never a cleared origin', async (_label, inputs, gap) => {
    const { cwd, env } = await setup();
    const unresolved = receipt({ kind: 'derivative', inputs });
    expect((await register(cwd, env, writeReceipt(unresolved), '--vendored')).code).toBe(2);
    expect((await register(cwd, env, writeReceipt(unresolved))).code).toBe(0);
    const registered = entry(cwd)!;
    expect(registered).toMatchObject({
      license: 'NOASSERTION',
      rights: { uses: ['placeholder'], audience: 'private', redistribution: 'none' },
      provenance: { license_source: 'unresolved', status: 'unresolved' },
    });
    expect(registered.provenance?.gaps?.join('\n')).toContain(gap);
    const published = await gm(['check', 'assets', '--publish', '--json'], { cwd, env });
    expect(published.out.join('\n')).toContain('placeholder-only');
  });
});

describe('gm assets register --receipt verifies before it writes (#3214)', () => {
  it('resolves a non-primary card file through its member path and pin', async () => {
    const { cwd, env } = await setup();
    const member = (pin: string) =>
      receipt({
        kind: 'derivative',
        ai_generated: false,
        prompt: { status: 'not-applicable' },
        inputs: [{ role: 'contributing', id: WALL, pin, member: COLORMAP }],
      });
    const before = lockText(cwd);
    const wrong = await register(cwd, env, writeReceipt(member(TORCH_PIN)));
    expect(wrong.code).toBe(2);
    expect(wrong.err.join('\n')).toContain('pin does not match');
    expect(lockText(cwd)).toBe(before);

    expect((await register(cwd, env, writeReceipt(member(COLORMAP_PIN)), '--vendored')).code).toBe(0);
    expect(entry(cwd)).toMatchObject({
      license: 'CC0-1.0',
      derived_from: [WALL],
      provenance: { status: 'asserted', receipt: { inputs: [{ member: COLORMAP }] } },
    });
  });

  it.each([
    ['bytes', receipt({ output: { kind: 'ui', path: TOKEN, sha256: sha('other-bytes') } })],
    ['path', receipt({ output: { kind: 'ui', path: 'art/ui/coin.png', sha256: sha('token-bytes') } })],
  ])('fails on a %s mismatch before changing anything', async (_label, value) => {
    const { cwd, env, blobs } = await setup();
    const before = lockText(cwd);
    const result = await register(cwd, env, writeReceipt(value));
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain('does not match');
    expect(lockText(cwd)).toBe(before);
    expect(readFileSync(join(cwd, TOKEN), 'utf8')).toBe('token-bytes');
    expect(existsSync(join(blobs, 'blobs'))).toBe(false);
  });

  it('leaves the same state when an identical receipt is registered again', async () => {
    const { cwd, env } = await setup();
    const file = writeReceipt(receipt());
    expect((await register(cwd, env, file)).code).toBe(0);
    const first = lockText(cwd);
    const again = await register(cwd, env, file);
    expect(again.code).toBe(0);
    expect(lockText(cwd)).toBe(first);

    writeFileSync(join(cwd, 'art/ui/badge.png'), 'token-bytes');
    const vendoredReceipt = writeReceipt(
      receipt({ output: { kind: 'ui', path: 'art/ui/badge.png', sha256: sha('token-bytes') } }),
    );
    const vendored = (args: string[]) => gm(['assets', 'register', 'art/ui/badge.png', ...args], { cwd, env });
    expect((await vendored(['--receipt', vendoredReceipt, '--game', 'g1', '--vendored'])).code).toBe(0);
    const second = lockText(cwd);
    expect((await vendored(['--receipt', vendoredReceipt, '--game', 'g1', '--vendored'])).code).toBe(0);
    expect(lockText(cwd)).toBe(second);
  });

  // The lock is the commit point: a failed write must never leave it naming bytes that moved or vanished.
  it('keeps the lock and the output when a write fails', async () => {
    const { cwd, env } = await setup();
    rmSync(join(cwd, 'CREDITS.md'), { force: true });
    mkdirSync(join(cwd, 'CREDITS.md', 'blocked'), { recursive: true });
    const before = lockText(cwd);
    await expect(register(cwd, env, writeReceipt(receipt()))).rejects.toThrow('EISDIR');
    expect(lockText(cwd)).toBe(before);
    expect(entry(cwd)).toBeUndefined();
    expect(readFileSync(join(cwd, TOKEN), 'utf8')).toBe('token-bytes');
  });

  it('validates and prints the entry on a dry run without writing', async () => {
    const { cwd, env, blobs } = await setup();
    const before = lockText(cwd);
    const result = await register(cwd, env, writeReceipt(receipt()), '--dry-run');
    expect(result.code).toBe(0);
    expect(JSON.parse(result.out.join('\n'))).toMatchObject({ id: 't3:g1/art/ui/token', license: 'MIT' });
    expect(lockText(cwd)).toBe(before);
    expect(existsSync(join(cwd, TOKEN))).toBe(true);
    expect(existsSync(join(blobs, 'blobs')) && readdirSync(join(blobs, 'blobs/sha256')).length > 0).toBe(false);
  });

  it('keeps the legacy --from path free of receipt-only flags', async () => {
    const { cwd, env } = await setup();
    const mixed = await gm(['assets', 'register', TOKEN, '--made-by-agent', '--vendored', '--game', 'g1'], {
      cwd,
      env,
    });
    expect(mixed.code).toBe(2);
    const legacy = await gm(['assets', 'register', TOKEN, '--made-by-agent', '--game', 'g1'], { cwd, env });
    expect(legacy.code).toBe(0);
    expect(entry(cwd)).toMatchObject({ license: 'LicenseRef-made-by-agent', source: 'blob' });
    expect(entry(cwd)?.provenance).toBeUndefined();
  });
});
