import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

import { renderStandaloneTemplate, type StandaloneCtx } from '../src/index.js';
import { fakePin } from './standalone-pin.js';

const ctx: StandaloneCtx = {
  slug: 'lantern',
  title: 'Lantern',
  repo: 'example/lantern',
  port: 4210,
  pin: fakePin,
};
const blob = {
  id: 't3:lantern/upstream/rom',
  sha256: 'b'.repeat(64),
  path: 'assets/rom.bin',
  source: 'blob' as const,
  license: 'licensed-fixture',
  rights: {
    uses: ['in-game' as const],
    audience: 'private' as const,
    redistribution: 'none' as const,
    attribution: null,
  },
  credit: {
    pack: 'fixture-pack',
    title: 'Fixture pack',
    attribution: 'Fixture author',
    licenseSource: 'receipt',
    source: { label: 'Fixture', url: 'https://example.test/pack' },
  },
  added: '2026-12-14',
};

function text(context: StandaloneCtx, path: string): string {
  const file = renderStandaloneTemplate(context).files.find((entry) => entry.path === path);
  if (typeof file?.content !== 'string') throw new Error(`no text file ${path}`);
  return file.content;
}

describe('renderStandaloneTemplate', () => {
  it('renders the same root game for the same inputs', () => {
    const first = renderStandaloneTemplate(ctx);
    expect(renderStandaloneTemplate(ctx)).toEqual(first);
    expect(first.files.map((file) => file.path)).toEqual(
      expect.arrayContaining([
        '.aiur/config.example',
        '.aiur/prompt.md.liquid',
        '.github/workflows/ci.yml',
        'AGENTS.md',
        'CREDITS.md',
        'RIGHTS.md',
        'assets.lock.json',
        'gm.manifest.json',
        'package.json',
        'pnpm-lock.yaml',
        'scripts/stage.ts',
        'source.json',
        'src/main.ts',
        'tests/conformance.test.ts',
        'tsconfig.json',
        'upstream/engine.ts',
        'vendor/core/aaaaaaaaaaaa/gm-sdk.tgz',
      ]),
    );
    expect(first.files.filter((file) => file.path.startsWith('.aiur/')).map((file) => file.path)).toEqual([
      '.aiur/config.example',
      '.aiur/prompt.md.liquid',
    ]);
  });

  it('records the pinned upstream revision, hashes and fixture rights', () => {
    const source = JSON.parse(text(ctx, 'source.json'));
    const engine = createHash('sha256').update(text(ctx, 'upstream/engine.ts')).digest('hex');
    expect(source.upstream).toMatchObject({
      revision: fakePin.sha,
      path: fakePin.upstream.path,
      license: 'CC0-1.0',
      files: { 'upstream/engine.ts': engine },
    });
    expect(text(ctx, 'RIGHTS.md')).toContain('CC0-1.0');
  });

  it('keeps host paths and credentials out, and declares the server port', () => {
    const { files } = renderStandaloneTemplate(ctx);
    for (const file of files) {
      if (typeof file.content !== 'string') continue;
      expect(file.content, file.path).not.toMatch(/\/home\/|\/Users\/|ghp_|github_pat_|BEGIN [A-Z ]*PRIVATE KEY/);
    }
    expect(parse(text(ctx, '.aiur/config.example')).server.port).toBe(4210);
  });

  it('records licensed assets as blob references without their bytes', () => {
    const licensed = { ...ctx, assets: [blob] };
    expect(JSON.parse(text(licensed, 'assets.lock.json')).assets).toEqual([blob]);
    expect(text(licensed, 'CREDITS.md')).toContain('Fixture author');
    expect(renderStandaloneTemplate(licensed).files.some((file) => file.path === blob.path)).toBe(false);
    expect(() => renderStandaloneTemplate({ ...ctx, assets: [{ ...blob, source: 'vendored' }] })).toThrow(
      /blob references/,
    );
  });

  it.each([
    { receiptPath: 'receipt' },
    { credit: { ...blob.credit, source: { label: 'Fixture', url: 'https://example.test/pack?signature=x' } } },
    { license: '/home/someone/receipt' },
    { license: '/root/receipt' },
    { license: 'file:///tmp/receipt' },
    { license: 'C:\\receipt' },
    { credit: { ...blob.credit, source: { label: 'Fixture', url: 'https://user@example.test/pack' } } },
    { license: 'Saved at /root/receipt' },
    { license: 'ghp_fixture' },
    { rights: { ...blob.rights, receipt: 'receipt' } },
    { credit: { ...blob.credit, source: { label: 'Fixture', url: 'https://example.test/pack#access_token=x' } } },
  ])('refuses an asset entry carrying private data: %j', (field) => {
    expect(() => renderStandaloneTemplate({ ...ctx, assets: [{ ...blob, ...field } as typeof blob] })).toThrow(
      /private data/,
    );
  });

  it('keeps ordinary attribution text and page anchors', () => {
    const credit = {
      ...blob.credit,
      attribution: 'Press "/" to open; https://example.test or mail a@example.test',
      source: { label: 'Profile: fixture', url: 'https://example.test/pack#license' },
    };
    expect(JSON.parse(text({ ...ctx, assets: [{ ...blob, credit }] }, 'assets.lock.json')).assets).toHaveLength(1);
  });

  it.each([
    [{ title: 'x'.repeat(81) }, /title/],
    [{ port: 0 }, /server port/],
    [{ port: 70_000 }, /server port/],
    [{ slug: '../escape' }, /game slug/],
    [{ repo: 'no-owner' }, /repository/],
    [{ title: ' ' }, /title/],
  ])('refuses %j', (override, message) => {
    expect(() => renderStandaloneTemplate({ ...ctx, ...override })).toThrow(message);
  });
});

it('refuses an asset entry that holds an access key of an agent (#4768)', () => {
  const assets = [{ ...blob, license: 'oga1.agt_fixture' }];
  expect(() => renderStandaloneTemplate({ ...ctx, assets })).toThrow(/private data/);
});
