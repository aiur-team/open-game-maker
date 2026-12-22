import type { AssetsLock, LockEntry } from '@ogm/contracts';
import type { ResolvedCard } from '@ogm/asset-cards';

export function card(overrides: Partial<ResolvedCard> = {}): ResolvedCard {
  return {
    schema: 'ogm.asset-card/1.1',
    vocab: '2026-10-26',
    id: 't1:fixture/orc@1',
    card_type: 'asset',
    status: 'reviewed',
    title: 'Orc',
    kind: 'model',
    subkind: 'character',
    source: {
      files: [{ path: 'orc.glb', sha256: `sha256:${'0'.repeat(64)}`, bytes: 1, format: 'glb', role: 'primary' }],
    },
    provenance: {},
    resolved: {
      license: 'CC0-1.0',
      rights: {
        uses: ['in-game', 'placeholder'],
        audience: 'public',
        redistribution: 'free',
      },
      style_family: 'chunky-low-poly',
      provenance: {},
    },
    ...overrides,
  } as ResolvedCard;
}

export const LOCK: AssetsLock = { version: 1, family: 'chunky-low-poly', pov: 'iso', assets: [] };

export function entry(overrides: Partial<LockEntry> = {}): LockEntry {
  return {
    id: 't1:fixture/orc@1',
    sha256: '0'.repeat(64),
    path: 'assets/model/fixture/orc.glb',
    license: 'CC0-1.0',
    rights: {
      uses: ['in-game', 'placeholder'],
      audience: 'public',
      redistribution: 'free',
      attribution: null,
    },
    credit: {
      pack: 'fixture',
      title: 'Fixture assets',
      licenseSource: 'Fixture CC0 declaration',
      attribution: 'none required',
      source: { label: 'test fixture' },
    },
    added: '2026-11-01',
    ...overrides,
  };
}
