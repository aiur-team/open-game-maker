import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { expect, it } from 'vitest';

it('starts the rank worker from node input-type module invocations', async () => {
  const moduleUrl = new URL('../dist/catalog-rank.js', import.meta.url).href;
  const program = `import { prepareCatalogRanks } from ${JSON.stringify(moduleUrl)}; await prepareCatalogRanks({ cards: [] });`;
  await expect(promisify(execFile)(process.execPath, ['--input-type=module', '-e', program])).resolves.toBeDefined();
}, 30_000);
