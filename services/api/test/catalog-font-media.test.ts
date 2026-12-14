import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';

import { safeMediaFile } from '../src/catalog/media.js';

it('recognizes browser font formats as catalogue media', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-font-'));
  try {
    for (const [extension, mime] of [
      ['ttf', 'font/ttf'],
      ['otf', 'font/otf'],
      ['woff', 'font/woff'],
      ['woff2', 'font/woff2'],
    ]) {
      writeFileSync(join(root, `font.${extension}`), 'font');
      expect((await safeMediaFile(root, `font.${extension}`))?.mime).toBe(mime);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
