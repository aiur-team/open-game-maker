import { describe, expect, it } from 'vitest';

import { previewKey } from '../src/index.js';

describe('previewKey', () => {
  it('fails closed to private keys unless redistribution permits previews', () => {
    expect(previewKey('a'.repeat(64), 'model-sheet', { audience: 'public', redistribution: 'free' })).toMatch(
      /^previews\//,
    );
    expect(previewKey('a'.repeat(64), 'model-sheet', { audience: 'public', redistribution: 'in-build' })).toMatch(
      /^previews\//,
    );
    expect(previewKey('a'.repeat(64), 'model-sheet', { audience: 'public', redistribution: 'none' })).toMatch(
      /^private\/previews\//,
    );
    expect(previewKey('a'.repeat(64), 'model-sheet', { audience: 'private', redistribution: 'in-build' })).toMatch(
      /^private\/previews\//,
    );
    expect(previewKey('a'.repeat(64), 'model-sheet', { redistribution: 'free' })).toMatch(/^private\/previews\//);
    expect(previewKey('a'.repeat(64), 'model-sheet', undefined)).toMatch(/^private\/previews\//);
  });

  it('includes render parameters in deterministic content addresses', () => {
    const first = previewKey(
      'a'.repeat(64),
      'model-sheet',
      { audience: 'public', redistribution: 'free' },
      { views: 6, size: 256 },
    );
    expect(first).toBe(
      previewKey(
        'a'.repeat(64),
        'model-sheet',
        { audience: 'public', redistribution: 'free' },
        { size: 256, views: 6 },
      ),
    );
    expect(first).not.toBe(
      previewKey(
        'a'.repeat(64),
        'model-sheet',
        { audience: 'public', redistribution: 'free' },
        { views: 1, size: 256 },
      ),
    );
  });
});

it('returns portable keys for public and private output paths', async () => {
  const { outputKey } = await import('../src/key.js');
  expect(outputKey('/fixture/previews/aa/model.webp', '/fixture')).toBe('previews/aa/model.webp');
  expect(outputKey('/fixture/private/previews/aa/model.webp', '/fixture')).toBe('private/previews/aa/model.webp');
  expect(() => outputKey('/fixture/model.webp', '/fixture')).toThrow('previews bucket');
  expect(() => outputKey('/other/previews/model.webp', '/fixture')).toThrow('asset library');
});
