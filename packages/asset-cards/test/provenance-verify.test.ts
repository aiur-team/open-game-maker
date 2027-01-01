import { createHash } from 'node:crypto';

import type { AssetProvenanceReceipt, LockEntry, ProvenanceInput } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import type { ProvenanceGrant } from '../src/provenance-grants.js';
import type { PinnedSource } from '../src/provenance-sources.js';
import { provenanceRecordDigest, verifyProvenance, type ProvenanceCheck } from '../src/provenance-verify.js';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
type Rights = LockEntry['rights'];
const rights = (over: Partial<Rights> = {}): Rights => ({
  uses: ['in-game', 'placeholder', 'style-reference', 'vision-input'],
  audience: 'public',
  redistribution: 'free',
  attribution: null,
  ...over,
});

const PRIVATE_PACK = 't1:private-pack/hero@v1';
const CREDIT_PACK = 't1:credit-pack/tile@v1';
const ND_PACK = 't1:nd-pack/statue@v1';

function card(id: string, over: Partial<PinnedSource> = {}): PinnedSource {
  return {
    id,
    license: 'CC0-1.0',
    rights: rights(),
    primary: 'a.png',
    files: [{ path: 'a.png', sha256: sha(id) }],
    ...over,
  };
}

const library = new Map<string, PinnedSource>([
  [
    PRIVATE_PACK,
    card(PRIVATE_PACK, {
      license: 'LicenseRef-private',
      rights: rights({ audience: 'private', redistribution: 'in-build' }),
    }),
  ],
  [CREDIT_PACK, card(CREDIT_PACK, { license: 'CC-BY-4.0', rights: rights({ attribution: 'Credit Artist' }) })],
  [
    ND_PACK,
    card(ND_PACK, { license: 'CC-BY-ND-4.0', rights: rights({ uses: ['in-game', 'placeholder', 'vision-input'] }) }),
  ],
]);

const input = (id: string, over: Partial<ProvenanceInput> = {}): ProvenanceInput => ({
  role: 'contributing',
  id,
  pin: library.get(id)?.files[0]?.sha256 ?? sha(id),
  ...over,
});

function asset(id: string, receipt: Partial<AssetProvenanceReceipt>, over: Partial<LockEntry> = {}): LockEntry {
  const path = `${id.slice('t3:game/'.length)}.png`;
  const bytes = sha(path);
  const full: AssetProvenanceReceipt = {
    schema: 'ogm.asset-provenance/1',
    kind: 'generated',
    producer: { type: 'tool', name: 'sprite-forge' },
    ai_generated: false,
    prompt: { status: 'not-applicable' },
    output: { kind: 'sprite', path, sha256: bytes },
    inputs: [],
    lineage: 'complete',
    ...receipt,
  };
  return {
    id,
    path,
    sha256: bytes,
    source: 'vendored',
    license: 'MIT',
    rights: rights({ audience: 'private' }),
    added: '2026-12-19',
    provenance: { receipt: full, digest: provenanceRecordDigest(full), license_source: 'default', status: 'asserted' },
    ...over,
  };
}

function grant(entry: LockEntry, over: Partial<ProvenanceGrant> = {}): ProvenanceGrant {
  return {
    game: 'game',
    asset: entry.id,
    output_sha256: entry.sha256,
    record_digest: entry.provenance!.digest,
    operations: ['embed'],
    audience: 'private',
    evidence: 'rights-review:r1',
    ...over,
  };
}

function check(entries: LockEntry[], over: Partial<ProvenanceCheck> = {}): string[] {
  const grants = over.grants ?? entries.filter((entry) => entry.provenance).map((entry) => grant(entry));
  return verifyProvenance({
    game: 'game',
    entries,
    sources: library,
    grants,
    operation: 'embed',
    audience: 'private',
    ...over,
  }).map(({ id, detail }) => `${id}: ${detail}`);
}

// The ticket's worked example: a private in-game input plus a credit-required input.
const sprite = asset(
  't3:game/art/sprite',
  { kind: 'composition', inputs: [input(PRIVATE_PACK), input(CREDIT_PACK)] },
  {
    license: 'LicenseRef-derived',
    rights: rights({ audience: 'private', redistribution: 'in-build', attribution: 'Credit Artist' }),
    derived_from: [PRIVATE_PACK, CREDIT_PACK],
  },
);

describe('the worked example', () => {
  it('passes private embedding of a composition whose inputs allow modification and in-game use', () => {
    expect(check([sprite])).toEqual([]);
  });

  it('keeps both restrictions, so the same composition fails a public export', () => {
    const exportGrant = grant(sprite, { operations: ['embed', 'export'], audience: 'public' });
    expect(check([sprite], { operation: 'export', audience: 'public', grants: [exportGrant] })).toEqual([
      `${sprite.id}: ${PRIVATE_PACK} is limited to a private audience`,
    ]);
  });

  it('refuses a composition that drops a required credit', () => {
    const uncredited = { ...sprite, rights: { ...sprite.rights, attribution: null } };
    expect(check([uncredited])).toEqual([`${sprite.id}: drops the credit ${CREDIT_PACK} requires`]);
  });

  it('carries the restrictions of every library ancestor behind a permissive derived card', () => {
    const derivedCard = { ...library.get(CREDIT_PACK)!, derived_from: [ND_PACK, PRIVATE_PACK] };
    const sources = new Map(library).set(CREDIT_PACK, derivedCard);
    const recolour = asset(
      't3:game/art/recolour',
      { kind: 'derivative', inputs: [input(CREDIT_PACK)] },
      { rights: rights({ audience: 'public', attribution: 'Credit Artist' }), derived_from: [CREDIT_PACK] },
    );
    const publicGrant = grant(recolour, { audience: 'public' });
    expect(check([recolour], { sources, audience: 'public', grants: [publicGrant] })).toEqual([
      `${recolour.id}: source rights prohibit derivatives of ${ND_PACK}`,
      `${recolour.id}: ${PRIVATE_PACK} is limited to a private audience`,
    ]);
  });
});

describe('records and grants', () => {
  it('passes a verified original MIT file with its grant, and fails it without one', () => {
    const original = asset('t3:game/art/token', {});
    expect(check([original])).toEqual([]);
    expect(check([original], { grants: [] })).toEqual([`${original.id}: no rights grant covers ${original.id}`]);
  });

  it('never clears a forged source-free receipt, a blob sha or a licence declaration alone', () => {
    const forged = asset(
      't3:game/art/forged',
      { kind: 'derivative', inputs: [] },
      { source: 'blob', license: 'CC0-1.0' },
    );
    expect(check([forged], { grants: [] })).toEqual([
      `${forged.id}: a derivative receipt lists no contributing input`,
      `${forged.id}: no rights grant covers ${forged.id}`,
    ]);
  });

  it('refuses a grant copied from another game, other bytes or another record', () => {
    const original = asset('t3:game/art/token', {});
    expect(check([original], { grants: [grant(original, { game: 'other-game' })] })).toEqual([
      `${original.id}: the rights grant was issued for another game`,
    ]);
    expect(check([original], { grants: [grant(original, { output_sha256: sha('x') })] })).toEqual([
      `${original.id}: the rights grant names other file bytes`,
    ]);
    expect(check([original], { grants: [grant(original, { record_digest: sha('x') })] })).toEqual([
      `${original.id}: the rights grant names another provenance record`,
    ]);
  });

  it('requires a grant covering a changed destination', () => {
    const original = asset('t3:game/art/token', {});
    expect(check([original], { operation: 'export' })).toEqual([
      `${original.id}: the rights grant does not cover export`,
    ]);
    expect(check([original], { audience: 'public' })).toEqual([
      `${original.id}: the rights grant covers a private audience, not public`,
    ]);
  });

  it('reports the exact diagnostic for a record whose digest does not match its receipt', () => {
    const original = asset('t3:game/art/token', {});
    const forged = { ...original, provenance: { ...original.provenance!, digest: sha('forged') } };
    const actual = provenanceRecordDigest(original.provenance!.receipt);
    expect(check([forged], { grants: [grant(forged)] })).toEqual([
      `${original.id}: provenance record digest ${sha('forged')} does not match its receipt (${actual})`,
      `${original.id}: the rights grant names another provenance record`,
    ]);
  });

  it('passes a public grant for a public audience and refuses an unresolved record', () => {
    const original = asset('t3:game/art/token', {});
    expect(check([original], { audience: 'public', grants: [grant(original, { audience: 'public' })] })).toEqual([]);
    const unresolved = { ...original, provenance: { ...original.provenance!, status: 'unresolved' as const } };
    expect(check([unresolved], { grants: [grant(original)] })).toEqual([`${original.id}: provenance is unresolved`]);
  });
});

describe('without host grants', () => {
  it('reports misuse of a source even when the host grants are missing', () => {
    const base = asset('t3:game/art/base', {}, { rights: rights({ uses: ['in-game'] }) });
    const mock = asset('t3:game/art/mock', { inputs: [input(base.id, { role: 'reference', pin: base.sha256 })] });
    expect(check([base, mock], { grants: undefined })).toEqual([
      `${base.id}: rights grants are unavailable on this host`,
      `${mock.id}: source ${base.id} fails provenance verification`,
      `${mock.id}: ${base.id} rights do not allow style-reference`,
      `${mock.id}: rights grants are unavailable on this host`,
    ]);
  });
});

describe('inputs and lineage', () => {
  it('fails closed on a no-derivatives input, an unknown source and a changed sha', () => {
    const nd = asset('t3:game/art/nd', { kind: 'derivative', inputs: [input(ND_PACK)] }, { derived_from: [ND_PACK] });
    expect(check([nd])).toEqual([`${nd.id}: source rights prohibit derivatives of ${ND_PACK}`]);
    const unknown = asset('t3:game/art/unknown', { kind: 'derivative', inputs: [input('t1:gone/x@v1')] });
    expect(check([unknown])).toEqual([`${unknown.id}: the asset library cannot verify t1:gone/x@v1`]);
    const stale = asset('t3:game/art/stale', { kind: 'derivative', inputs: [input(CREDIT_PACK, { pin: sha('old') })] });
    expect(check([stale])).toEqual([`${stale.id}: ${CREDIT_PACK} pin is stale: its primary file has changed`]);
    const changed = { ...sprite, sha256: sha('edited') };
    expect(check([changed], { grants: [grant(sprite)] })).toContain(
      `${sprite.id}: the receipt output sha256 does not match the locked file`,
    );
  });

  it('fails closed on a hidden indirect ingredient and on cyclic game lineage', () => {
    const hidden = new Map(library).set(CREDIT_PACK, {
      ...library.get(CREDIT_PACK)!,
      derived_from: ['t1:secret/x@v1'],
    });
    const derived = asset(
      't3:game/art/hidden',
      { kind: 'derivative', inputs: [input(CREDIT_PACK)] },
      { rights: rights({ audience: 'private', attribution: 'Credit Artist' }) },
    );
    expect(check([derived], { sources: hidden })).toEqual([
      `${derived.id}: ${CREDIT_PACK} has an ingredient the asset library cannot verify: t1:secret/x@v1`,
    ]);
    const unrecorded = { ...derived, derived_from: [CREDIT_PACK, 't3:game/art/other'] };
    expect(check([unrecorded])).toEqual([
      `${derived.id}: the lock lists ingredient t3:game/art/other that the receipt does not record`,
    ]);

    const a = asset('t3:game/art/a', {
      kind: 'derivative',
      inputs: [input('t3:game/art/b', { pin: sha('art/b.png') })],
    });
    const b = asset('t3:game/art/b', {
      kind: 'derivative',
      inputs: [input('t3:game/art/a', { pin: sha('art/a.png') })],
    });
    expect(check([a, b])).toEqual([
      `${b.id}: cyclic provenance at ${a.id}`,
      `${a.id}: source ${b.id} fails provenance verification`,
    ]);
  });

  it('checks a game-made input through its own record and grant', () => {
    const base = asset('t3:game/art/base', {});
    const recolour = asset(
      't3:game/art/recolour',
      { kind: 'derivative', inputs: [input(base.id, { pin: base.sha256 })] },
      { derived_from: [base.id] },
    );
    expect(check([base, recolour])).toEqual([]);
    const legacy = { ...base, provenance: undefined };
    expect(check([legacy, recolour])).toEqual([
      `${base.id}: has no provenance record, so its rights cannot be verified`,
      `${recolour.id}: source ${base.id} fails provenance verification`,
    ]);
  });

  it('checks a reference input against style-reference, vision-input and the processing route', () => {
    const local = card('t1:local-pack/ref@v1', {
      license: 'LicenseRef-local',
      rights: rights({ uses: ['in-game', 'style-reference'] }),
    });
    const sources = new Map(library).set(local.id, local);
    const ref = (producer: string, provider?: string) =>
      asset('t3:game/art/mock', {
        ai_generated: true,
        producer: { type: 'tool', name: producer },
        ...(provider ? { model: { provider } } : {}),
        inputs: [input(local.id, { role: 'reference' })],
      });
    // The approved broker exception: style-reference alone may leave the host through the broker.
    expect(check([ref('mock-broker', 'example-provider')], { sources })).toEqual([]);
    expect(check([ref('other-tool', 'example-provider')], { sources })).toEqual([
      `t3:game/art/mock: ${local.id} rights do not allow vision-input on the other-tool route`,
      `t3:game/art/mock: ${local.id} may only be processed locally, not by example-provider`,
    ]);
    // A route that names no provider cannot show that a local-only reference stayed on the host.
    expect(check([ref('other-tool')], { sources })).toEqual([
      `t3:game/art/mock: ${local.id} rights do not allow vision-input on the other-tool route`,
      `t3:game/art/mock: ${local.id} may only be processed locally, not by an unnamed provider`,
    ]);
    const unpinned = asset('t3:game/art/mock', { inputs: [input(local.id, { role: 'reference', pin: undefined })] });
    expect(check([unpinned], { sources })).toEqual([`t3:game/art/mock: ${local.id} has no pin`]);
    const nd = asset('t3:game/art/mock', { inputs: [input(ND_PACK, { role: 'reference' })] });
    expect(check([nd])).toEqual([`t3:game/art/mock: ${ND_PACK} rights do not allow style-reference`]);
  });
});

describe('existing paths and host failures', () => {
  it('leaves entries without a provenance record to their existing checks', () => {
    const pack = { ...sprite, id: CREDIT_PACK, source: 'library' as const, provenance: undefined };
    expect(check([pack], { grants: undefined })).toEqual([]);
  });

  it('fails closed when the host cannot read grants or the game is unknown', () => {
    const original = asset('t3:game/art/token', {});
    expect(
      verifyProvenance({
        game: 'game',
        entries: [original],
        sources: library,
        grants: undefined,
        operation: 'embed',
        audience: 'private',
      }).map((f) => f.detail),
    ).toEqual(['rights grants are unavailable on this host']);
    expect(check([original], { game: undefined })).toEqual([
      `${original.id}: the game is unknown, so no rights grant can apply`,
    ]);
  });
});

describe('catalogue reuse (#3220)', () => {
  it('keeps material that may not be redistributed out of the catalogue, while it still embeds', () => {
    const LOCKED = 't1:locked-pack/hero@v1';
    const sources = new Map(library).set(LOCKED, card(LOCKED, { rights: rights({ redistribution: 'none' }) }));
    const derived = asset('t3:game/art/hero', { kind: 'derivative', inputs: [input(LOCKED)] });
    const grants = [grant(derived, { operations: ['embed', 'catalogue'] })];
    expect(check([derived], { sources, grants })).toEqual([]);
    expect(check([derived], { sources, grants, operation: 'catalogue' })).toEqual([
      `${derived.id}: ${LOCKED} rights prohibit redistribution, so it cannot be catalogued for reuse`,
    ]);
  });
});
