import { expect, it } from 'vitest';

import { evaluateTree } from '../../src/boundary/index.js';

it('refuses symlinks whose targets are unavailable or empty', () => {
  for (const content of [undefined, '']) {
    const verdict = evaluateTree({
      actor: 'agent',
      blocklist: new Set(),
      draft: true,
      files: [
        {
          path: 'links/unknown',
          status: 'added',
          bytes: 1,
          sha256: '0'.repeat(64),
          binary: false,
          mode: '120000',
          content,
        },
      ],
      lockfile: { version: 1, family: 'any', pov: 'iso', assets: [] },
      profileNames: [],
      visibility: 'private',
    });
    expect(verdict.reasons).toContainEqual(expect.objectContaining({ code: 'path' }));
  }
});
