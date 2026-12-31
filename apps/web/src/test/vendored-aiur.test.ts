import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, it } from 'vitest';

const vendor = resolve(import.meta.dirname, '../../vendor');
const recorded = (folder: string) => {
  const note = join(vendor, folder, 'VENDORED.md');
  return existsSync(note) ? /```sha256\n([\s\S]*?)```/u.exec(readFileSync(note, 'utf8'))?.[1] : undefined;
};
const packages = readdirSync(vendor).filter((folder) => recorded(folder));

// An edit here would be a copy of Aiur's logic that no review of theirs covers; a half update mixes two versions.
it.each(packages)('%s holds exactly the files of the reviewed package', (folder) => {
  const root = join(vendor, folder);
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== 'VENDORED.md')
    .map((entry) => join(entry.parentPath, entry.name));
  const actual = files.map(
    (file) => `${createHash('sha256').update(readFileSync(file)).digest('hex')}  ${relative(root, file)}`,
  );
  expect(actual.sort()).toEqual(recorded(folder)!.trim().split('\n').sort());
});

it('finds the ticket details package', () => expect(packages).toContain('aiur-ticket-details'));
it('finds the vendored packages', () => expect(packages.length).toBeGreaterThan(0));
