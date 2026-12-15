import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import * as assetCards from '@ogm/asset-cards';
import type { LicenseRow } from '@ogm/asset-cards';
import type { AssetsLock, LockEntry } from '@ogm/contracts';

import {
  exportBlockers,
  toExportBlocker,
  type ExportMode,
  type ExportSource,
  type RightsBlocker,
} from '../src/assets-export/plan.js';

const MODES = ['personal', 'shareable'] as const;
const PUBLIC_FREE: LockEntry['rights'] = {
  audience: 'public',
  redistribution: 'free',
  uses: ['in-game'],
  attribution: null,
};
const PRIVATE_IN_BUILD = { ...PUBLIC_FREE, audience: 'private', redistribution: 'in-build' } as const;
const LICENSES = JSON.parse(
  readFileSync(new URL('../../asset-cards/data/licenses.json', import.meta.url), 'utf8'),
) as LicenseRow[];

const EXPECTED_BLOCKERS: Record<string, Record<ExportMode, RightsBlocker['code'] | null>> = {
  'CC-BY-4.0': { personal: null, shareable: null },
  'CC-BY-ND-4.0': { personal: null, shareable: null },
  'CC-BY-SA-4.0': { personal: null, shareable: null },
  'CC0-1.0': { personal: null, shareable: null },
  'LicenseRef-ansimuz-free': { personal: null, shareable: null },
  'LicenseRef-caseportman-royalty-free': { personal: 'unconfirmed-license', shareable: 'unconfirmed-license' },
  'LicenseRef-hattap-commercial': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-itch-custom': { personal: 'unconfirmed-license', shareable: 'unconfirmed-license' },
  'LicenseRef-kevin-owned': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-limezu-commercial': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-limezu-standard': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-pixelfrog-enemy': { personal: 'no-redistribution', shareable: 'no-redistribution' },
  'LicenseRef-pixelfrog-free': { personal: null, shareable: null },
  'LicenseRef-pixelfrog-warfare': { personal: 'no-redistribution', shareable: 'no-redistribution' },
  'LicenseRef-Pixabay-Content-License': { personal: 'unconfirmed-license', shareable: 'unconfirmed-license' },
  'LicenseRef-smallscaleint-itch': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-sidetrax-royalty-free': { personal: 'not-personal-ok', shareable: 'private-audience' },
  'LicenseRef-Sonniss-GDC': { personal: 'unconfirmed-license', shareable: 'unconfirmed-license' },
  'LicenseRef-synty-personal': { personal: 'not-personal-ok', shareable: 'private-audience' },
  MIT: { personal: null, shareable: null },
  NOASSERTION: { personal: 'noassertion', shareable: 'noassertion' },
  'OFL-1.1': { personal: null, shareable: null },
};

function entry(overrides: Partial<LockEntry> = {}): LockEntry {
  return {
    id: 't1:fixture-pack/sample@1',
    path: 'assets/sample.png',
    license: 'CC0-1.0',
    rights: PUBLIC_FREE,
    sha256: 'a'.repeat(64),
    added: '2026-12-12',
    ...overrides,
  };
}

function lock(...assets: LockEntry[]): AssetsLock {
  return { version: 1, family: 'pixel-art', pov: 'side', assets };
}

describe('exportBlockers', () => {
  it('applies both export modes to every licence in the emitted registry', () => {
    expect(Object.keys(EXPECTED_BLOCKERS).sort()).toEqual(LICENSES.map((row) => row.id).sort());
    for (const row of LICENSES) {
      const { forbids: _, ...rights } = row.ceiling;
      const asset = entry({ license: row.id, rights });
      for (const mode of MODES) {
        const code = EXPECTED_BLOCKERS[row.id]![mode];
        expect(exportBlockers(lock(asset), mode), `${row.id} ${mode}`).toEqual(
          code === null ? [] : [expect.objectContaining({ id: asset.id, pack: 'fixture-pack', license: row.id, code })],
        );
      }
    }
  });

  it.each(MODES)('names missing rights in %s mode even when the current card grants rights', (mode) => {
    const { rights, ...legacy } = entry();
    expect(exportBlockers(lock(legacy as LockEntry), mode, { currentRights: new Map([[legacy.id, rights]]) })).toEqual([
      expect.objectContaining({ id: legacy.id, pack: 'fixture-pack', license: legacy.license, code: 'no-rights' }),
    ]);
  });

  it.each(MODES)('fails closed when recorded rights have an unknown redistribution value in %s mode', (mode) => {
    const asset = entry();
    const malformed = { ...asset, rights: { ...asset.rights, redistribution: 'unknown' } } as unknown as LockEntry;
    expect(exportBlockers(lock(malformed), mode)).toEqual([
      expect.objectContaining({ id: asset.id, pack: 'fixture-pack', code: 'no-rights' }),
    ]);
  });

  it('fails closed when recorded or current rights have no attribution field', () => {
    const asset = entry();
    const { attribution: _, ...partialRights } = asset.rights;
    const malformed = partialRights as LockEntry['rights'];
    const blocker = expect.objectContaining({ id: asset.id, code: 'no-rights' });
    expect(exportBlockers(lock({ ...asset, rights: malformed }), 'shareable')).toEqual([blocker]);
    expect(exportBlockers(lock(asset), 'shareable', { currentRights: new Map([[asset.id, malformed]]) })).toEqual([
      blocker,
    ]);
  });

  it.each(MODES)(
    'rejects unknown and NOASSERTION-alias licences with otherwise exportable rights in %s mode',
    (mode) => {
      const unknown = entry({ id: 't1:fixture-pack/other@1', license: 'LicenseRef-made-up' });
      const alias = entry({ license: 'UNKNOWN-ITCH-FREE' });
      expect(exportBlockers(lock(alias, unknown), mode)).toEqual([
        expect.objectContaining({
          id: unknown.id,
          pack: 'fixture-pack',
          license: unknown.license,
          code: 'unknown-license',
        }),
        expect.objectContaining({ id: alias.id, pack: 'fixture-pack', license: alias.license, code: 'noassertion' }),
      ]);
    },
  );

  it('allows a personal export only if every asset can go on the device', () => {
    const licenseFor = assetCards.licenseFor;
    const personalLicense = 'LicenseRef-limezu-commercial';
    const approvedRow: LicenseRow = {
      ...licenseFor(personalLicense)!,
      personal_devices: { by: 'kevin', on: '2026-12-12', quote: 'Personal device copies are permitted.' },
    };
    const lookup = vi.spyOn(assetCards, 'licenseFor').mockImplementation((license) => {
      return license === personalLicense ? approvedRow : licenseFor(license);
    });
    const publicAsset = entry({ id: 't1:kenney-fixture/tile@1' });
    const personalAsset = entry({ license: personalLicense, rights: PRIVATE_IN_BUILD });
    const unreadAsset = entry({
      id: 't1:other-pack/book@1',
      license: 'LicenseRef-itch-custom',
      rights: PRIVATE_IN_BUILD,
    });
    try {
      expect(exportBlockers(lock(publicAsset, personalAsset), 'personal')).toEqual([]);
      expect(exportBlockers(lock(publicAsset, personalAsset, unreadAsset), 'personal')).toEqual([
        expect.objectContaining({ id: unreadAsset.id, code: 'unconfirmed-license' }),
      ]);
      expect(exportBlockers(lock(publicAsset, personalAsset), 'shareable')).toEqual([
        expect.objectContaining({ id: personalAsset.id, code: 'private-audience' }),
      ]);
      const restricted = { ...personalAsset, rights: { ...personalAsset.rights, redistribution: 'none' } as const };
      expect(exportBlockers(lock(restricted), 'personal')).toEqual([
        expect.objectContaining({ id: personalAsset.id, code: 'no-redistribution' }),
      ]);
    } finally {
      lookup.mockRestore();
    }
  });

  it('allows the recorded Blobs soundtrack licence in personal mode only', () => {
    const credit = {
      pack: 'blobs:soundtrack:fixture-song',
      title: 'Fixture song',
      attribution: 'Fixture artist',
      licenseSource: 'https://pixabay.com/service/license-summary/',
      source: { label: 'derived from pixabay-music-curated' },
    };
    const track = entry({
      id: 't3:blobs/audio/soundtrack/fixture-song',
      license: 'LicenseRef-Pixabay-Content-License',
      rights: PRIVATE_IN_BUILD,
      derived_from: ['t1:pixabay-music-curated/fixture-song-116998@2026-11-03'],
      credit,
    });
    expect(exportBlockers(lock(track), 'personal')).toEqual([]);
    expect(exportBlockers(lock(track), 'shareable')).toEqual([
      expect.objectContaining({ id: track.id, pack: 'pixabay-music-curated', code: 'private-audience' }),
    ]);
    const unknownTrack = { ...track, derived_from: ['t1:pixabay-music-curated/unread-song-123456@2026-11-03'] };
    const otherGame = { ...track, id: 't3:another-game/audio/soundtrack/fixture-song' };
    const withoutLicenceSource = { ...track, credit: { ...credit, licenseSource: 'unverified' } };
    for (const unverified of [unknownTrack, otherGame, withoutLicenceSource]) {
      expect(exportBlockers(lock(unverified), 'personal')).toEqual([
        expect.objectContaining({ id: unverified.id, code: 'unconfirmed-license' }),
      ]);
    }
  });

  it('accepts documented first-party art and its same-game derivatives', () => {
    const source = entry({
      id: 't3:fixture-game/ui/source',
      source: 'vendored',
      license: 'LicenseRef-made-by-agent',
      credit: {
        pack: 'fixture-game:made',
        title: 'Fixture source art',
        attribution: 'Fixture creator',
        licenseSource: 'created for this game',
        source: { label: 'agent-generated' },
      },
    });
    const derived = { ...source, id: 't3:fixture-game/ui/derived', derived_from: [source.id] };
    expect(exportBlockers(lock(derived, source), 'shareable')).toEqual([]);
    const thirdPartyDerived = { ...derived, derived_from: ['t1:fixture-vendor/prop@1'] };
    expect(exportBlockers(lock(thirdPartyDerived), 'shareable')).toEqual([
      expect.objectContaining({ id: derived.id, pack: 'fixture-vendor', code: 'unknown-license' }),
    ]);
  });

  it('honors the more restrictive audience from the lock and the current card', () => {
    const asset = entry();
    const currentRights = new Map([[asset.id, { ...PUBLIC_FREE, audience: 'private' } as const]]);
    expect(exportBlockers(lock(asset), 'shareable', { currentRights })).toEqual([
      expect.objectContaining({ id: asset.id, code: 'private-audience' }),
    ]);
    expect(
      exportBlockers(lock({ ...asset, rights: currentRights.get(asset.id)! }), 'shareable', {
        currentRights: new Map([[asset.id, PUBLIC_FREE]]),
      }),
    ).toEqual([expect.objectContaining({ id: asset.id, code: 'private-audience' })]);
  });

  it('does not infer personal-device approval for a public licence on a private card', () => {
    const asset = entry();
    const currentRights = new Map([[asset.id, PRIVATE_IN_BUILD]]);
    expect(exportBlockers(lock(asset), 'personal', { currentRights })).toEqual([
      expect.objectContaining({ id: asset.id, code: 'not-personal-ok' }),
    ]);
  });

  it.each(MODES)('honors the most restrictive redistribution from the lock, card, and registry in %s mode', (mode) => {
    const asset = entry();
    const restrictedRights = { ...PUBLIC_FREE, redistribution: 'none' } as const;
    for (const [locked, current] of [
      [asset, restrictedRights],
      [{ ...asset, rights: restrictedRights }, PUBLIC_FREE],
      [{ ...asset, license: 'LicenseRef-pixelfrog-enemy' }, PUBLIC_FREE],
    ] as const) {
      const currentRights = new Map([[locked.id, current]]);
      expect(exportBlockers(lock(locked), mode, { currentRights })).toEqual([
        expect.objectContaining({ id: locked.id, code: 'no-redistribution' }),
      ]);
    }
  });

  it.each(MODES)('blocks derivatives of sources that now prohibit redistribution in %s mode', (mode) => {
    const sourceId = 't1:fixture-vendor/source@1';
    const asset = entry({ id: 't3:fixture-game/ui/derived', derived_from: [sourceId] });
    const currentRights = new Map([
      [asset.id, PUBLIC_FREE],
      [sourceId, { ...PUBLIC_FREE, redistribution: 'none' } as const],
    ]);
    expect(exportBlockers(lock(asset), mode, { currentRights })).toEqual([
      expect.objectContaining({ id: asset.id, pack: 'fixture-vendor', code: 'no-redistribution' }),
    ]);
  });

  it('refuses a current source record with missing rights', () => {
    const sourceId = 't1:fixture-vendor/source@1';
    const asset = entry({ id: 't3:fixture-game/ui/derived', derived_from: [sourceId] });
    const source = { status: 'reviewed', license: asset.license } as ExportSource;
    expect(exportBlockers(lock(asset), 'shareable', { currentSources: new Map([[sourceId, source]]) })).toEqual([
      expect.objectContaining({ id: asset.id, code: 'source-unverified', reason: expect.stringContaining(sourceId) }),
    ]);
  });

  it('refuses generated provenance that names a collection instead of a source asset', () => {
    const collectionId = 't1:fixture-pack@1';
    const asset = entry();
    const source: ExportSource = { status: 'reviewed', license: asset.license, rights: asset.rights };
    const currentSources = new Map([
      [asset.id, { ...source, derivedFrom: [collectionId] }],
      [collectionId, source],
    ]);
    expect(exportBlockers(lock(asset), 'shareable', { currentSources })).toEqual([
      expect.objectContaining({
        id: asset.id,
        code: 'source-unverified',
        reason: expect.stringContaining(collectionId),
      }),
    ]);
  });

  it.each(MODES)('requires a locked game-owned source with usable rights in %s mode', (mode) => {
    const source = entry({ id: 't3:fixture-game/ui/source' });
    const asset = entry({ id: 't3:fixture-game/ui/derived', derived_from: [source.id] });
    expect(exportBlockers(lock(asset, source), mode)).toEqual([]);
    expect(exportBlockers(lock(asset), mode)).toEqual([
      expect.objectContaining({ id: asset.id, code: 'source-unverified', reason: expect.stringContaining(source.id) }),
    ]);
    const restricted = { ...source, rights: { ...source.rights, redistribution: 'none' } as const };
    expect(exportBlockers(lock(asset, restricted), mode)).toEqual([
      expect.objectContaining({ id: asset.id, code: 'no-redistribution' }),
      expect.objectContaining({ id: source.id, code: 'no-redistribution' }),
    ]);
  });

  it.each(MODES)('allows only unchanged copies under the no-derivatives licence in %s mode', (mode) => {
    const source = entry({ license: 'CC-BY-ND-4.0' });
    const modified = entry({ id: 't3:fixture-game/recoloured', license: source.license, derived_from: [source.id] });
    const currentSources = new Map([
      [source.id, { status: 'reviewed' as const, license: source.license, rights: source.rights }],
    ]);
    expect(exportBlockers(lock(source, modified), mode, { currentSources })).toEqual([
      expect.objectContaining({ id: modified.id, code: 'no-redistribution' }),
    ]);
  });

  it.each(MODES)('refuses a changed licence on a derivative of a locked source in %s mode', (mode) => {
    const sources = [
      entry({ license: 'CC-BY-ND-4.0' }),
      entry({ id: 't3:fixture-game/source', license: 'CC-BY-ND-4.0' }),
    ];
    for (const source of sources) {
      const derivative = entry({ id: 't3:fixture-game/recoloured', derived_from: [source.id] });
      expect(exportBlockers(lock(source, derivative), mode)).toEqual([
        expect.objectContaining({
          id: derivative.id,
          code: 'source-unverified',
          reason: expect.stringContaining(source.id),
        }),
      ]);
    }
  });

  it('refuses a cycle of independently locked source entries', () => {
    const first = 't3:fixture-game/ui/first';
    const second = 't3:fixture-game/ui/second';
    const assets = [entry({ id: first, derived_from: [second] }), entry({ id: second, derived_from: [first] })];
    expect(exportBlockers(lock(...assets), 'shareable')).toEqual(
      assets.map((asset) =>
        expect.objectContaining({ id: asset.id, code: 'source-unverified', reason: expect.stringContaining('cycle') }),
      ),
    );
  });

  it.each(MODES)('blocks placeholder-only rights from the lock or the current card in %s mode', (mode) => {
    const asset = entry();
    const placeholder: LockEntry['rights'] = { ...PUBLIC_FREE, uses: ['placeholder'] };
    const blocker = expect.objectContaining({ id: asset.id, code: 'needs-in-game' });
    expect(exportBlockers(lock({ ...asset, rights: placeholder }), mode)).toEqual([blocker]);
    const currentRights = new Map([[asset.id, placeholder]]);
    expect(exportBlockers(lock(asset), mode, { currentRights })).toEqual([blocker]);
  });

  it('sorts blockers by pack, then by asset ID, and names a game-owned asset', () => {
    const ids = ['t1:zzz/prop@1', 't2:aaa/pack@1', 't2:aaa/other@1', 't3:fixture-game/image'];
    const assets = ids.map((id) => entry({ id, license: 'NOASSERTION' }));
    expect(exportBlockers(lock(...assets), 'shareable').map(({ id, pack }) => [id, pack])).toEqual([
      [ids[2], 'aaa'],
      [ids[1], 'aaa'],
      [ids[3], 'game-owned'],
      [ids[0], 'zzz'],
    ]);
  });

  it('keeps the asset, pack and licence in the export wire reason', () => {
    const asset = entry({ license: 'LicenseRef-limezu-commercial', rights: PRIVATE_IN_BUILD });
    const [blocker] = exportBlockers(lock(asset), 'shareable');
    expect(toExportBlocker(blocker!)).toMatchObject({
      kind: 'rights',
      assetId: asset.id,
      pack: 'fixture-pack',
      reason: expect.stringContaining(`(${asset.license})`),
    });
  });
});
