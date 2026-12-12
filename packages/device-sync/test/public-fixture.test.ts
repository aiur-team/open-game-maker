import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

import { b64uDecode, parseOgmsync, readDataTree, verifyRecord } from '../src/index.js';

function files(root: string, relative = ''): string[] {
  return readdirSync(join(root, relative), { withFileTypes: true }).flatMap((entry) => {
    const path = join(relative, entry.name);
    return entry.isDirectory() ? files(root, path) : [path];
  });
}

it('imports the checked-in public tree and companion sync file with valid signatures', () => {
  const root = fileURLToPath(new URL('./fixtures/OGM/', import.meta.url));
  const paths = files(root);
  expect(paths.some((path) => /(?:device\.key|credential\.json)$/.test(path))).toBe(false);
  const tree = readDataTree(
    paths.map((path) => ({ path: `OGM/${path}`, text: () => readFileSync(join(root, path), 'utf8') })),
  );
  const archive = parseOgmsync(readFileSync(join(root, 'outbox/example.ogmsync'), 'utf8'));
  expect(tree.invalid).toEqual([]);
  expect(archive.records).toEqual(tree.records);
  expect(tree.records.filter(({ type }) => type === 'score')).toHaveLength(41);
  expect(tree.records.filter(({ type }) => type === 'save')).toHaveLength(4);
  expect(tree.records.some((record) => record.type === 'save' && record.baseRevision === 3)).toBe(true);
  const key = b64uDecode(archive.header!.publicKey);
  expect(verifyRecord(archive.header!, key)).toBe(true);
  expect(archive.records.every((record) => verifyRecord(record, key))).toBe(true);
});
