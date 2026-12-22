import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { TestProject } from 'vitest/node';

import { migratedImage } from './migrated-db.js';

declare module 'vitest' {
  export interface ProvidedContext {
    migratedDbFile: string;
  }
}

/** Migrate once per run and hand every worker the result. */
export default function setup(project: TestProject): () => void {
  const dir = mkdtempSync(join(tmpdir(), 'ogm-api-migrated-'));
  const file = join(dir, 'migrated.sqlite3');
  writeFileSync(file, migratedImage());
  project.provide('migratedDbFile', file);
  return () => rmSync(dir, { recursive: true, force: true });
}
