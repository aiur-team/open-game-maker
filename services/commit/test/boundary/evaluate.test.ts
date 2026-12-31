import { describe, expect, it } from 'vitest';

import type { AssetsLock } from '@ogm/contracts';

import {
  evaluateBoundary,
  evaluateDiff,
  evaluateTree,
  type BoundaryInput,
  type BoundaryRule,
} from '../../src/boundary/index.js';

const emptyLock: AssetsLock = {
  version: 1,
  family: 'any',
  pov: 'iso',
  assets: [],
};

function input(overrides: Partial<Omit<BoundaryInput, 'mode'>> = {}): Omit<BoundaryInput, 'mode'> {
  return {
    actor: 'agent',
    blocklist: new Set(),
    draft: true,
    files: [],
    lockfile: emptyLock,
    profileNames: [],
    visibility: 'private',
    ...overrides,
  };
}

describe('boundary evaluator', () => {
  it('allows a clean diff and tree', () => {
    const clean = input({
      files: [
        {
          path: 'src/game.ts',
          status: 'modified',
          bytes: 20,
          sha256: 'a'.repeat(64),
          binary: false,
          content: 'export const score = 1;\n',
        },
      ],
    });

    expect(evaluateDiff(clean)).toEqual({ allowed: true, reasons: [] });
    expect(evaluateTree({ ...clean, draft: false })).toEqual({ allowed: true, reasons: [] });
  });

  it.each([
    { terms: ['profile', 'profiles'], label: 'generic terms' },
    {
      terms: ['Browser Profile', 'Browser Profiles', 'Performance Profile', 'Color Profile'],
      label: 'complete phrases',
    },
  ])('allows technical profile descriptions with $label in the profile list', ({ terms }) => {
    const content = [
      'Run with isolated browser profiles.',
      'Check the other Browser Profile, the performance profile, and the color profile.',
    ].join('\n');
    const notes = {
      path: 'qa/acceptance.md',
      status: 'added' as const,
      bytes: Buffer.byteLength(content),
      sha256: 'a'.repeat(64),
      binary: false,
      content,
    };
    const release = input({ draft: false, profileNames: [...terms, 'Alice Example'], files: [notes] });
    expect(evaluateTree(release)).toEqual({ allowed: true, reasons: [] });

    const withPersonalDetails = `${content}\nBrowser profile for player profile: Alice Example (alice@example.co.uk).`;
    expect(
      evaluateTree({
        ...release,
        files: [{ ...notes, content: withPersonalDetails, bytes: Buffer.byteLength(withPersonalDetails) }],
      }),
    ).toEqual({
      allowed: false,
      reasons: [
        { code: 'pii', path: notes.path, detail: 'personal information (profile term) at line 3' },
        { code: 'pii', path: notes.path, detail: 'personal information (email address) at line 3' },
      ],
    });
  });

  it('runs every rule without short-circuiting', () => {
    const verdict = evaluateTree(
      input({
        draft: false,
        visibility: 'public',
        blocklist: null,
        files: [
          {
            path: '.github/workflows/x.yml',
            status: 'added',
            bytes: 40,
            sha256: 'b'.repeat(64),
            binary: false,
            content: 'token: ghp_abcdefghijklmnopqrstuvwxyz123456\n',
          },
        ],
      }),
    );

    expect(new Set(verdict.reasons.map(({ code }) => code))).toEqual(new Set(['path', 'denylist', 'secret']));
  });

  it('keeps fifty reasons and appends an overflow summary', () => {
    const rules: BoundaryRule[] = [
      () =>
        Array.from({ length: 60 }, (_, index) => ({
          code: 'path' as const,
          detail: `reason ${index + 1}`,
        })),
    ];

    const verdict = evaluateBoundary({ ...input(), mode: 'diff' }, rules);

    expect(verdict.reasons).toHaveLength(51);
    expect(verdict.reasons.at(-1)?.detail).toBe('… and 10 more');
  });

  it('fails a tree without a rights lock', () => {
    expect(evaluateTree(input({ lockfile: null, draft: false }))).toMatchObject({
      allowed: false,
      reasons: [{ code: 'rights', path: 'assets.lock.json', detail: 'assets.lock.json is missing' }],
    });
  });
});
