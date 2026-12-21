import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { scopedLockfile } from '../../src/boundary/lockfile-scope.js';

function locks() {
  const base = {
    lockfileVersion: '9.0',
    settings: { autoInstallPeers: true },
    importers: {
      'games/a': { dependencies: { old: { specifier: '1.0.0', version: '1.0.0' } } },
      'games/b': { dependencies: { other: { specifier: '1.0.0', version: '1.0.0' } } },
    },
    packages: {
      'old@1.0.0': { resolution: { integrity: 'old' } },
      'other@1.0.0': { resolution: { integrity: 'other' } },
    },
    snapshots: { 'old@1.0.0': {}, 'other@1.0.0': {} },
  };
  const head = structuredClone(base) as typeof base & {
    packages: Record<string, unknown>;
    snapshots: Record<string, unknown>;
  };
  head.importers['games/a'].dependencies.old = { specifier: '2.0.0', version: '2.0.0' };
  head.packages['old@2.0.0'] = { resolution: { integrity: 'new' } };
  head.snapshots['old@2.0.0'] = {};
  return { base, head };
}
const check = (base: unknown, head: ReturnType<typeof locks>['head']) => {
  const dependencies = Object.fromEntries(
    Object.entries(head.importers['games/a'].dependencies).map(([name, entry]) => [name, entry.specifier]),
  );
  return scopedLockfile(stringify(base), stringify(head), 'games/a', JSON.stringify({ dependencies }));
};

describe('game lockfile scope', () => {
  it('allows the first game in an instance with no resolved packages yet', () => {
    const base = { lockfileVersion: '9.0', importers: { '.': {} } };
    const head = {
      ...base,
      importers: { ...base.importers, 'games/a': { dependencies: { zod: { specifier: '4.6.7', version: '4.6.7' } } } },
      packages: { 'zod@4.6.7': { resolution: { integrity: 'new' } } },
      snapshots: { 'zod@4.6.7': {} },
    };
    expect(
      scopedLockfile(stringify(base), stringify(head), 'games/a', JSON.stringify({ dependencies: { zod: '4.6.7' } })),
    ).toBe(true);
  });
  it('allows a game to add or replace its own dependency', () => {
    const { base, head } = locks();
    expect(check(base, head)).toBe(true);
  });
  it('rejects edits to another game, shared package metadata, or unrelated additions', () => {
    const a = locks();
    a.head.importers['games/b'].dependencies.other.specifier = '2.0.0';
    expect(check(a.base, a.head)).toBe(false);
    const b = locks();
    b.head.packages['other@1.0.0'] = { resolution: { integrity: 'tampered' } };
    expect(check(b.base, b.head)).toBe(false);
    const c = locks();
    c.head.packages['unrelated@1.0.0'] = {};
    c.head.snapshots['unrelated@1.0.0'] = {};
    expect(check(c.base, c.head)).toBe(false);
    const d = locks();
    d.head.snapshots['other@1.0.0'] = { dependencies: { old: '2.0.0' } };
    expect(check(d.base, d.head)).toBe(false);
    const e = locks();
    delete e.head.packages['other@1.0.0'];
    delete e.head.snapshots['other@1.0.0'];
    expect(check(e.base, e.head)).toBe(false);
  });
  it('rejects malformed locks and changes to shared lock settings', () => {
    const { base, head } = locks();
    head.settings.autoInstallPeers = false;
    expect(check(base, head)).toBe(false);
    expect(scopedLockfile('bad: [', stringify(head), 'games/a', '{}')).toBe(false);
  });
  it('requires the selected importer to match the changed game manifest', () => {
    const { base, head } = locks();
    expect(
      scopedLockfile(stringify(base), stringify(head), 'games/a', JSON.stringify({ dependencies: { old: '2.0.0' } })),
    ).toBe(true);
    expect(
      scopedLockfile(stringify(base), stringify(head), 'games/a', JSON.stringify({ dependencies: { old: '1.0.0' } })),
    ).toBe(false);
  });
  it('accepts an auto-installed declared peer and rejects an undeclared one', () => {
    const { base, head } = locks();
    (head.importers['games/a'].dependencies as Record<string, unknown>).peer = { specifier: '1.0.0', version: '1.0.0' };
    head.packages['peer@1.0.0'] = {};
    head.snapshots['peer@1.0.0'] = {};
    const declared = JSON.stringify({ dependencies: { old: '2.0.0' }, peerDependencies: { peer: '1.0.0' } });
    expect(scopedLockfile(stringify(base), stringify(head), 'games/a', declared)).toBe(true);
    const undeclared = JSON.stringify({ dependencies: { old: '2.0.0' } });
    expect(scopedLockfile(stringify(base), stringify(head), 'games/a', undeclared)).toBe(false);
    const optional = JSON.stringify({
      dependencies: { old: '2.0.0' },
      peerDependencies: { peer: '1.0.0' },
      peerDependenciesMeta: { peer: { optional: true } },
    });
    delete (head.importers['games/a'].dependencies as Record<string, unknown>).peer;
    delete head.packages['peer@1.0.0'];
    delete head.snapshots['peer@1.0.0'];
    expect(scopedLockfile(stringify(base), stringify(head), 'games/a', optional)).toBe(true);
  });
  it('refuses changing another game’s optional peer context', () => {
    const { base, head } = locks();
    Object.assign(base.packages['other@1.0.0'], {
      peerDependencies: { peer: '^1.0.0' },
      peerDependenciesMeta: { peer: { optional: true } },
    });
    head.packages['other@1.0.0'] = structuredClone(base.packages['other@1.0.0']);
    head.importers['games/a'].dependencies.old = { specifier: '1.0.0', version: '1.0.0' };
    delete head.packages['old@2.0.0'];
    delete head.snapshots['old@2.0.0'];
    (head.importers['games/a'].dependencies as Record<string, unknown>).peer = { specifier: '1.0.0', version: '1.0.0' };
    head.packages['peer@1.0.0'] = {};
    head.snapshots['peer@1.0.0'] = {};
    head.importers['games/b'].dependencies.other.version = '1.0.0(peer@1.0.0)';
    delete head.snapshots['other@1.0.0'];
    head.snapshots['other@1.0.0(peer@1.0.0)'] = { optionalDependencies: { peer: '1.0.0' } };
    expect(check(base, head)).toBe(false);
    head.importers['games/b'].dependencies.other.version = '1.0.0(peer@2.0.0)';
    delete head.snapshots['other@1.0.0(peer@1.0.0)'];
    head.snapshots['other@1.0.0(peer@2.0.0)'] = { optionalDependencies: { peer: '2.0.0' } };
    expect(check(base, head)).toBe(false);
  });
});
