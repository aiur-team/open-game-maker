import { createHash } from 'node:crypto';

import { expect, it } from 'vitest';

import { canonical, serializeLibraryInventory } from '../src/inventory-snapshot-compact.js';
import { inventoryMatches, parseLibraryInventory } from '../src/inventory-snapshot.js';

it('refuses private source metadata but preserves public attribution URLs', () => {
  const source = {
    id: 't1:example/item@1',
    license: 'CC-BY-4.0',
    rights: {
      uses: ['in-game' as const],
      audience: 'public' as const,
      redistribution: 'free' as const,
      attribution: '',
    },
  };
  for (const unsafe of [
    '/home/creator/private/license.txt',
    'Source file: /mnt/private/licence.txt',
    'Serial: ABCD-1234-EFGH',
    'download https://example.test/download/file.zip',
    'https://example.test/file?X-Amz-Signature=secret',
    `ghp_${'x'.repeat(30)}`,
    'a'.repeat(64),
  ]) {
    expect(() =>
      serializeLibraryInventory([], [source.id], [{ ...source, rights: { ...source.rights, attribution: unsafe } }]),
    ).toThrow(/private|sensitive/i);
  }
  const safe = {
    ...source,
    rights: { ...source.rights, attribution: 'Artist; https://creativecommons.org/licenses/by/4.0/' },
  };
  expect(() => parseLibraryInventory(serializeLibraryInventory([], [source.id], [safe]))).not.toThrow();
});

it('rejects duplicate JSON keys instead of accepting hidden source metadata', () => {
  const source = {
    id: 't1:example/item@1',
    license: 'CC-BY-4.0',
    rights: {
      uses: ['in-game' as const],
      audience: 'public' as const,
      redistribution: 'free' as const,
      attribution: 'Artist',
    },
  };
  const text = serializeLibraryInventory([], [source.id], [source]);
  const nested = text.replace(
    '"attribution":"Artist"',
    '"attribution":"Serial: ABCD-1234-EFGH","attribution":"Artist"',
  );
  const root = text.replace('"sourceIds":[', '"sourceIds":["/home/secret"],"sourceIds":[');
  expect(() => parseLibraryInventory(nested)).toThrow(/inventory/i);
  expect(() => parseLibraryInventory(root)).toThrow(/inventory/i);
  expect(() => parseLibraryInventory(JSON.stringify(JSON.parse(text), null, 2))).not.toThrow();
});

it('rejects old snapshots even with a valid checksum', () => {
  const old = JSON.parse(serializeLibraryInventory([], [], []));
  old.version = 2;
  delete old.sha256;
  old.sha256 = createHash('sha256').update(canonical(old)).digest('hex');
  expect(() => parseLibraryInventory(JSON.stringify(old))).toThrow(/inventory/i);
});

it('keeps 314,190 distinct hashes under 25 MiB and matches them exactly', () => {
  const count = 314_190;
  const sha = (value: number) => value.toString(16).padStart(64, '0');
  const records = Array.from({ length: count }, (_, index) => ({
    path: sha(index + count),
    sha256: sha(index),
    kind: 'asset' as const,
  }));
  const text = serializeLibraryInventory(records, [], []);
  expect(Buffer.byteLength(text)).toBeLessThan(25 * 1024 * 1024);
  const inventory = parseLibraryInventory(text);
  const first = sha(0);
  const middle = sha(Math.floor(count / 2));
  const last = sha(count - 1);
  const absent = sha(count + 10);
  expect(inventoryMatches(inventory, new Set([first, middle, last, absent]))).toEqual(new Set([first, middle, last]));
}, 30_000);

it('fits 648,820 distinct hashes within the 80 MiB metadata limit', () => {
  const count = 648_820;
  const sha = (value: number) => value.toString(16).padStart(64, '0');
  const records = Array.from({ length: count }, (_, index) => {
    const value = sha(index);
    return { path: value, sha256: value, kind: 'asset' as const };
  });
  const text = serializeLibraryInventory(records, [], []);
  expect(Buffer.byteLength(text)).toBeLessThan(80 * 1024 * 1024);
  const inventory = parseLibraryInventory(text);
  const wanted = new Set([sha(0), sha(count - 1), sha(count)]);
  expect(inventoryMatches(inventory, wanted)).toEqual(new Set([sha(0), sha(count - 1)]));
}, 30_000);
