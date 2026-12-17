import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { evaluateRules as evaluateBoundary } from '../../src/boundary/evaluate.js';
import { buildInlineDiffInput } from '../../src/boundary/inputs.js';
import type { Repository } from '../../src/types.js';
import { fakeRequest } from '../helpers.js';

const repository: Repository = { owner: 'fixture', name: 'game', visibility: 'private' };

describe('builder-supported vendored file formats', () => {
  it.each(['jpg', 'jpeg', 'gif', 'flac', 'm4a', 'aac', 'ttf', 'otf', 'woff'])(
    'treats .%s as binary and permits it when pinned',
    async (extension) => {
      const path = `assets/item.${extension}`;
      const content = 'small synthetic bytes';
      const lock = {
        version: 1,
        family: 'any',
        pov: 'side',
        assets: [
          {
            id: `t3:x/assets/item.${extension}`,
            path,
            sha256: createHash('sha256').update(content).digest('hex'),
            source: 'vendored',
            license: 'CC0-1.0',
            rights: { uses: ['in-game'], audience: 'public', redistribution: 'free', attribution: null },
            added: '2026-12-15',
          },
        ],
      };
      const { request } = fakeRequest(() => ({
        encoding: 'base64',
        content: Buffer.from(JSON.stringify(lock)).toString('base64'),
      }));
      const input = await buildInlineDiffInput({
        request,
        repository,
        baseSha: 'base-sha',
        blocklist: new Set(),
        profileNames: [],
        files: [{ path, content }],
      });
      expect(input.files[0]?.binary).toBe(true);
      expect(evaluateBoundary(input)).toEqual({ allowed: true, reasons: [] });
    },
  );
});
