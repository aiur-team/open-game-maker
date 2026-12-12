import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { expect, it } from 'vitest';

import { evaluateBoundary } from '../../commit/src/boundary/evaluate.js';
import {
  BlobFactCache,
  buildDiffInput,
  buildInlineTreeInput,
  buildTreeInput,
} from '../../commit/src/boundary/inputs.js';
import { GitHubRequestError } from '../../commit/src/github-request.js';
import { fakeRequest } from '../../commit/test/helpers.js';
import { optimizedThumbnail } from '../src/catalog/thumbnail-cache.js';

it('rejects actual restricted WebP bytes in PR, release and inline checks, including cached and renamed blobs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ogm-tile-boundary-'));
  try {
    const png = await sharp({ create: { width: 16, height: 16, channels: 4, background: '#ba1223' } })
      .png()
      .toBuffer();
    const tile = await optimizedThumbnail(root, png);
    const sha = tile.digest.slice(0, 40);
    const path = 'public/preview.bin';
    const { request, calls } = fakeRequest(({ route }) => {
      if (route.endsWith('/contents/{path}')) throw new GitHubRequestError('missing', 404);
      if (route.endsWith('/git/commits/{commit_sha}')) return { tree: { sha: 'tree' } };
      if (route.endsWith('/git/trees/{tree_sha}'))
        return { truncated: false, tree: [{ path, mode: '100644', type: 'blob', sha, size: tile.bytes.length }] };
      if (route.endsWith('/git/blobs/{file_sha}'))
        return { encoding: 'base64', content: tile.bytes.toString('base64'), size: tile.bytes.length };
      throw new Error(`unexpected route ${route}`);
    });
    const repository = { owner: 'example', name: 'game', visibility: 'public' as const };
    const common = { request, repository, blocklist: new Set<string>(), profileNames: [] };
    const diff = await buildDiffInput({
      ...common,
      prNumber: 1,
      pull: { number: 1, headSha: 'head', draft: false },
      changed: [{ filename: path, status: 'added', sha }],
    });
    const cache = new BlobFactCache();
    const tree = await buildTreeInput({ ...common, sha: 'release', blobCache: cache });
    const cachedTree = await buildTreeInput({ ...common, sha: 'release', blobCache: cache });
    const inline = buildInlineTreeInput({
      files: [{ path: 'renamed.bin', content: tile.bytes.toString('latin1') }],
      blocklist: new Set<string>(),
      profileNames: [],
      visibility: 'public',
    });
    for (const input of [diff.input, tree, cachedTree, inline]) {
      expect(evaluateBoundary(input).reasons).toContainEqual(
        expect.objectContaining({
          code: 'denylist',
          detail: 'private catalogue preview cannot enter a game repository',
        }),
      );
    }
    expect(calls.filter(({ route }) => route.endsWith('/git/blobs/{file_sha}'))).toHaveLength(2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
