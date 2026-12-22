import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { MIGRATIONS_DIR } from '../src/migrate.js';

const journal = JSON.parse(readFileSync(join(MIGRATIONS_DIR, 'meta/_journal.json'), 'utf8')) as {
  entries: { tag: string }[];
};

/** Every migration in the journal, in order. Tests read it from here, so a new migration edits no test. */
export const expectedMigrations = journal.entries.map(({ tag }) => `${tag}.sql`);

/** The migrations a database still needs when `first` is the oldest one it lacks. */
export function migrationsFrom(first: string): string[] {
  const index = expectedMigrations.indexOf(first);
  if (index < 0) throw new Error(`${first} is not in the migration journal`);
  return expectedMigrations.slice(index);
}
