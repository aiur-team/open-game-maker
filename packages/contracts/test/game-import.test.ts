import { describe, expect, it } from 'vitest';

import {
  ImportRequest,
  ImportRunReceiptUpdate,
  ImportRunView,
  ImportSourceIdentity,
  ImportStage,
  ImportStatus,
  projectImportRunView,
} from '../src/index.js';

const commit = 'a'.repeat(40);
const digest = 'b'.repeat(64);
const at = '2026-12-15T12:00:00.000Z';
const request = {
  upstreamUrl: 'https://github.com/Example/Fixture.git/',
  slug: 'test-fixture',
  title: 'Original fixture',
};
const view = {
  schemaVersion: 1,
  revision: 1,
  id: 'imp_60df2d99-605f-486f-911f-26e467739511',
  status: 'blocked',
  currentStage: 'rights',
  source: { repository: 'example/fixture', id: 42, revision: commit },
  target: { repository: 'example/test-fixture', visibility: 'private' },
  attempt: 0,
  cancelRequested: false,
  updatedAt: at,
  blockers: [{ stage: 'rights', code: 'rights_review_required' }],
  receipts: [{ stage: 'inspect', at, attempt: 0, outcome: 'passed', evidenceDigest: digest }],
} as const;

describe('game import contracts', () => {
  it('normalizes repository and explicit-commit URLs', () => {
    expect(ImportRequest.parse(request).upstreamUrl).toBe('https://github.com/example/fixture');
    expect(
      ImportRequest.parse({ ...request, upstreamUrl: `https://GITHUB.COM/Example/Fixture/commit/${commit}/` })
        .upstreamUrl,
    ).toBe(`https://github.com/example/fixture/tree/${commit}`);
  });

  it.each([
    'http://github.com/example/fixture',
    'https://github.com.evil.test/example/fixture',
    'https://secret@github.com/example/fixture',
    'https://github.com:443/example/fixture',
    'https://github.com/example/%2e%2e',
    'https://github.com/example/../fixture',
    'https://github.com/example/fixture?token=secret',
    'https://github.com/example/fixture#branch',
    'https://github.com/example/fixture/tree/main',
    'https://github.com/example/fixture/commit/abcdef',
  ])('rejects an unsupported source URL %s', (upstreamUrl) => {
    expect(ImportRequest.safeParse({ ...request, upstreamUrl }).success).toBe(false);
  });

  it.each(['', '..', '-fixture', 'bad--slug', 'bad/slug', 'Uppercase', 'a'.repeat(49), 'ad-min'])(
    'rejects an invalid registration slug %s',
    (slug) => {
      expect(ImportRequest.safeParse({ ...request, slug }).success).toBe(false);
    },
  );

  it('uses the game manifest title limit when admitting a plan', () => {
    expect(ImportRequest.parse({ ...request, title: `  ${'a'.repeat(80)}  ` }).title).toHaveLength(80);
    expect(ImportRequest.safeParse({ ...request, title: 'a'.repeat(81) }).success).toBe(false);
  });

  it('pins the public stages and run statuses', () => {
    expect(ImportStage.options).toEqual([
      'inspect',
      'rights',
      'provision',
      'adapt',
      'build',
      'conformance',
      'register',
      'complete',
    ]);
    expect(ImportStatus.options).toEqual(['planned', 'running', 'blocked', 'failed', 'cancelled', 'complete']);
    expect(ImportRunView.safeParse(view).success).toBe(true);
    expect(ImportRunView.safeParse({ ...view, currentStage: 'publish' }).success).toBe(false);
    expect(ImportRunView.safeParse({ ...view, status: 'pending' }).success).toBe(false);
    expect(ImportRunView.safeParse({ ...view, id: 'imp_unvalidated' }).success).toBe(false);
    expect(ImportRunView.safeParse({ ...view, gameId: 'g_60df2d99-605f-486f-911f-26e467739511' }).success).toBe(true);
    expect(ImportRunView.safeParse({ ...view, gameId: 'private-token' }).success).toBe(false);
    expect(ImportRunView.safeParse({ ...view, receipts: [...view.receipts, ...view.receipts] }).success).toBe(false);
  });

  it('projects a strict view without private nested or top-level run data', () => {
    const record = {
      ...ImportRunView.parse(view),
      checkout: '/var/tmp/private-checkout',
      token: 'private-token',
      source: { ...view.source, cache: '/var/tmp/private-cache' },
      target: { ...view.target, token: 'private-target-token' },
      blockers: [{ ...view.blockers[0], stderr: 'private process output' }],
      receipts: [{ ...view.receipts[0], checkout: '/var/tmp/private-checkout' }],
    };
    expect(ImportRunView.safeParse(record).success).toBe(false);
    expect(projectImportRunView(record)).toEqual(view);
    expect(() =>
      projectImportRunView({ ...record, receipts: [{ ...view.receipts[0], evidenceDigest: record.token }] }),
    ).toThrow();
  });

  it('represents admission before inspection and still requires a complete source pin', () => {
    const source = { repository: view.source.repository };
    const admitted = {
      ...view,
      status: 'planned',
      currentStage: 'inspect',
      source,
      blockers: [],
      receipts: [],
    };
    expect(ImportRunView.parse(admitted).source).toEqual(source);
    expect(ImportRunView.safeParse({ ...admitted, source: { ...source, id: 42 } }).success).toBe(false);
    expect(ImportSourceIdentity.safeParse(source).success).toBe(false);
    expect(ImportSourceIdentity.parse(view.source)).toEqual(view.source);
  });

  it('rejects fields reserved for the server inside a worker update', () => {
    const { status, currentStage, source, target, blockers, receipts } = view;
    const progress = { status, currentStage, source, target, blockers, receipts };
    const update = { revision: 1, leaseToken: '60df2d99-605f-486f-911f-26e467739511', progress };
    expect(ImportRunReceiptUpdate.parse(update)).toEqual(update);
    expect(
      ImportRunReceiptUpdate.safeParse({ ...update, progress: { ...progress, cancelRequested: false } }).success,
    ).toBe(false);
  });
});
