import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildIndex, provenanceRecordDigest, toCatalogAsset, verifiedProvenanceSources } from '@ogm/asset-cards';
import type { AssetProvenanceReceipt, AssetsLock } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { gm, library, tempDir } from './helpers.js';

/** #3220: an approved agent-made original travels from one game, through the catalogue, into a second game. */
const repo = fileURLToPath(new URL('../../../', import.meta.url));
const bytes = 'approved portrait pixels';
const sha256 = createHash('sha256').update(bytes).digest('hex');
const ID = 't3:portrait-game/art/portrait';
const CARD = 't1:portrait-generated/portrait@1';
const PROMPT_REF = 'mock-receipt:portrait-0001';
const receipt: AssetProvenanceReceipt = {
  schema: 'ogm.asset-provenance/1',
  kind: 'generated',
  producer: { type: 'skill', name: 'gm-image-mock', version: '2026-12-16' },
  ai_generated: true,
  model: { provider: 'example-provider', name: 'example-model' },
  prompt: { status: 'recorded', ref: PROMPT_REF },
  output: { kind: 'sprite', path: 'art/portrait.png', sha256 },
  inputs: [],
  lineage: 'complete',
};
const digest = provenanceRecordDigest(receipt);
const rights = { uses: ['in-game', 'placeholder'], audience: 'private', redistribution: 'free', attribution: null };
const json = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

function grant(operations: string[]) {
  return {
    game: 'portrait-game',
    asset: ID,
    output_sha256: sha256,
    record_digest: digest,
    operations,
    audience: 'private',
    evidence: 'rights-review:r1',
  };
}

function writeGrants(root: string, grants: unknown[]) {
  mkdirSync(join(root, 'provenance-grants'), { recursive: true });
  json(join(root, 'provenance-grants', 'portrait-game.json'), { schema: 'ogm.asset-rights-grants/1', grants });
}

/** Card templates for the generated set, with reviewed MIT private rights matching the record. */
function templates(): string {
  const dir = tempDir('promote-cards-');
  const fixture = (name: string) =>
    JSON.parse(readFileSync(join(repo, 'packages/contracts/fixtures/cards', name), 'utf8')) as Record<string, any>;
  const collection = fixture('collection-kenney-mini-dungeon.json');
  collection.id = 't1:portrait-generated@1';
  collection.title = 'Portrait game originals';
  collection.license = 'MIT';
  delete collection.collection_info.pack_manifest;
  collection.collection_info.vendor = 'open-game-maker';
  collection.rights = {
    ...rights,
    processing: 'any',
    basis: [
      {
        type: 'license',
        license: 'MIT',
        ref: 'portrait-game provenance record',
        ...rights,
        set_by: { role: 'intake-code' },
        confirmed_by: 'kevin',
        date: '2026-12-21',
      },
    ],
  };
  const asset = fixture('sprite-kenney-tiny-dungeon-knight.json');
  asset.id = CARD;
  asset.title = 'Portrait';
  asset.collection = collection.id;
  json(join(dir, 'collection.card.json'), collection);
  json(join(dir, 'asset.card.json'), asset);
  return dir;
}

/** `portrait-game` holds one registered original; the host library holds its grants. */
function setup(operations = ['embed', 'catalogue']) {
  const game = join(tempDir('promote-'), 'portrait-game');
  mkdirSync(join(game, 'art'), { recursive: true });
  writeFileSync(join(game, 'art', 'portrait.png'), bytes);
  const entry = {
    id: ID,
    path: 'art/portrait.png',
    sha256,
    source: 'vendored',
    license: 'MIT',
    rights,
    credit: {
      pack: 'portrait-game:made:MIT',
      title: 'Made for this game',
      licenseSource: 'created for this game',
      attribution: 'none required',
      source: { label: 'agent-made' },
    },
    added: '2026-12-21',
    provenance: { receipt, digest, license_source: 'default', status: 'asserted' },
  };
  json(join(game, 'assets.lock.json'), { version: 1, family: 'pixel-art', pov: 'iso', assets: [entry] });
  const root = library();
  writeGrants(root, [grant(operations)]);
  const env = { OGM_ASSETS_ROOT: root };
  const promote = () =>
    gm(['assets', 'promote', ID, '--cards', templates(), '--verdict', 'Use this portrait', '--ticket', '3220'], {
      cwd: game,
      env,
    });
  const use = async () => {
    const cwd = tempDir('second-game-');
    return { cwd, ...(await gm(['assets', 'use', CARD, '--family', 'pixel-art', '--pov', 'iso'], { cwd, env })) };
  };
  return { game, root, env, promote, use };
}

describe('gm assets promote', () => {
  it('catalogues an approved original and registers it in a second game with its SHA and AI flag', async () => {
    const { game, root, env, promote, use } = setup();
    const promoted = await promote();
    expect(promoted.code, promoted.err.join('\n')).toBe(0);
    expect(promoted.out).toEqual([CARD]);
    const cardText = readFileSync(join(root, 'sets/portrait-generated/cards/portrait.card.json'), 'utf8');
    const card = JSON.parse(cardText);
    expect(card.generation).toEqual({ method: 'ai', tool: 'gm-image-mock' });
    expect(card.generated).toMatchObject({
      method: 'receipt',
      verdict_quote: 'Use this portrait',
      recipe: { path: 'portrait/provenance.json', parameters: { record_digest: digest, source_asset: ID } },
    });
    expect(card.source.content_hash).toBe(`sha256:${sha256}`);
    // Serialized cards carry neither the prompt reference nor a host path.
    expect(cardText).not.toContain(PROMPT_REF);
    expect(cardText).not.toContain(game);
    expect(cardText).not.toContain(root);

    const search = await gm(['assets', 'search', '--generated', '--json'], { env });
    expect(search.code, search.err.join('\n')).toBe(0);
    const listed = search.out.join('\n');
    expect(listed).toContain(CARD);
    expect(listed).toContain('"generation":{"method":"ai"');
    expect(listed).not.toContain(PROMPT_REF);
    expect(listed).not.toContain(game);
    // The private catalogue's projection: AI flag and rights, no recipe, prompt or path.
    const index = await buildIndex(root);
    const promotedCard = index.cards.find((item) => item.id === CARD)!;
    const tile = toCatalogAsset(
      promotedCard,
      'sprite',
      { id: 'portrait-generated', vendor: 'ogm', title: 't', storeUrl: null },
      index.collections[promotedCard.collection!],
    );
    expect(tile).toMatchObject({ id: CARD, aiGenerated: true, license: 'MIT', rights: { audience: 'private' } });
    const tileText = JSON.stringify(tile);
    for (const secret of [PROMPT_REF, 'provenance.json', 'art/portrait.png', game, root])
      expect(tileText).not.toContain(secret);

    const used = await use();
    expect(used.code, used.err.join('\n')).toBe(0);
    const lock = JSON.parse(readFileSync(join(used.cwd, 'assets.lock.json'), 'utf8')) as AssetsLock;
    expect(lock.assets[0]).toMatchObject({
      id: CARD,
      sha256,
      source: 'library',
      license: 'MIT',
      rights,
      meta: { generation: { method: 'ai' } },
    });
  });

  it('refuses an asset whose grant allows it only inside its own game build', async () => {
    const { promote } = setup(['embed']);
    const refused = await promote();
    expect(refused.code).toBe(2);
    expect(refused.err.join('\n')).toContain('the rights grant does not cover catalogue');
  });

  it('refuses a stale revision whose bytes changed after registration', async () => {
    const { game, promote } = setup();
    writeFileSync(join(game, 'art', 'portrait.png'), 'edited later');
    const refused = await promote();
    expect(refused.code).toBe(2);
    expect(refused.err.join('\n')).toContain('sha256 does not match the lock');
  });
});

describe('promoted asset reuse', () => {
  it('stops reuse once the catalogue grant is revoked or the library bytes change', async () => {
    const { root, promote, use } = setup();
    expect((await promote()).code).toBe(0);
    writeGrants(root, [grant(['embed'])]);
    const revoked = await use();
    expect(revoked.code).toBe(2);
    expect(revoked.err.join('\n')).toContain('the rights grant does not cover catalogue');
    writeGrants(root, [grant(['embed', 'catalogue'])]);
    expect((await use()).code).toBe(0);
    writeFileSync(join(root, 'sets/portrait-generated/1/extracted/portrait/portrait.png'), 'swapped');
    const swapped = await use();
    expect(swapped.code).toBe(2);
    expect(swapped.err.join('\n')).toContain('its library file is not the promoted revision');
  });

  it('fails a second game that already locked it, its refresh, and derivatives citing it, once the grant goes', async () => {
    const { root, env, promote, use } = setup();
    expect((await promote()).code).toBe(0);
    const { cwd } = await use();
    const check = () => gm(['check', 'assets', '--repo-visibility', 'private'], { cwd, env });
    const passed = await check();
    expect(passed.code, passed.err.join('\n')).toBe(0);
    expect((await verifiedProvenanceSources(root, [CARD])).has(CARD)).toBe(true);

    writeGrants(root, [grant(['embed'])]);
    const failed = await check();
    expect(failed.code).toBe(1);
    expect(failed.err.join('\n')).toContain(`${CARD}  provenance  cannot be reused`);
    const refresh = await gm(['assets', 'use', CARD, '--refresh'], { cwd, env });
    expect(refresh.code).toBe(2);
    expect(refresh.err.join('\n')).toContain('the rights grant does not cover catalogue');
    // A derivative's receipt can no longer verify the withdrawn card as its source.
    expect((await verifiedProvenanceSources(root, [CARD])).has(CARD)).toBe(false);
  });
});
