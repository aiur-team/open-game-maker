import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { preparedLibrary, SYNTY, WALL } from './assets-fixture.js';
import { gm, tempDir } from './helpers.js';

const DRUMS = 't1:sidetrax-pack-60-battle/war-drums@v1';
const LOOP = 't1:kenney-music-loops/loops/night-patrol@1.1';

function env(root = preparedLibrary()) {
  return { cwd: tempDir(), env: { OGM_ASSETS_ROOT: root } };
}

const handoff = (where: ReturnType<typeof env>, ...args: string[]) => gm(['sprite-forge', 'handoff', ...args], where);

describe('gm sprite-forge handoff checks grants before a provider sees an input (#3217)', () => {
  it('declines an input without the style-reference grant', async () => {
    const result = await handoff(env(), DRUMS, '--route', 'mock-broker');
    expect(result.code).toBe(1);
    expect(result.err).toEqual([`${DRUMS} rights do not allow style-reference`]);
    expect(result.out).toEqual([]);
  });

  it('declines a vision-path input without the vision-input grant', async () => {
    const root = preparedLibrary();
    const collection = join(root, 'packs/kenney-music-loops/collection.card.json');
    const card = JSON.parse(readFileSync(collection, 'utf8')) as {
      rights: { uses: string[]; basis: { uses: string[] }[] };
    };
    const withoutVision = (uses: string[]) => uses.filter((use) => use !== 'vision-input');
    card.rights.uses = withoutVision(card.rights.uses);
    for (const basis of card.rights.basis) basis.uses = withoutVision(basis.uses);
    writeFileSync(collection, JSON.stringify(card));
    const where = env(root);

    /* The broker's scoped exception needs only style-reference; any other model route also needs vision-input. */
    expect((await handoff(where, LOOP, '--route', 'mock-broker')).code).toBe(0);
    const vision = await handoff(where, LOOP, '--route', 'codex');
    expect(vision.code).toBe(1);
    expect(vision.err).toEqual([`${LOOP} rights do not allow vision-input on the codex route`]);
  });

  it('refuses an eligible local-only input on an unapproved remote route but keeps the broker-mock exception', async () => {
    const where = env();
    const remote = await handoff(where, SYNTY, '--route', 'codex');
    expect(remote.code).toBe(1);
    expect(remote.err).toEqual([`${SYNTY} is local-only and codex is not an approved route for it`]);

    /* The exception lets the reference reach the broker; it still comes back as a pinned reference input, so the
       resulting asset's registration re-checks the card instead of inheriting a clearance. */
    const broker = await handoff(where, SYNTY, WALL, '--route', 'mock-broker');
    expect(broker.err).toEqual([]);
    expect(broker.code).toBe(0);
    expect(broker.out.map((line) => JSON.parse(line) as unknown)).toEqual([
      { role: 'reference', id: SYNTY, pin: expect.stringMatching(/^[0-9a-f]{64}$/) },
      { role: 'reference', id: WALL, pin: 'ed9fc37375fc85fa21dba37c688a140114ec3cb93ed4071c2abd145d375652e1' },
    ]);
  });

  it('lets gm assets variant refuse a reference without the grant before it writes a file', async () => {
    const root = preparedLibrary();
    const cwd = tempDir();
    const where = { cwd, env: { OGM_ASSETS_ROOT: root, OGM_BLOB_ROOT: tempDir('gm-blobs-') } };
    expect((await gm(['assets', 'use', WALL, '--family', 'chunky-low-poly', '--pov', 'iso'], where)).code).toBe(0);
    const result = await gm(
      [
        'assets',
        'variant',
        WALL,
        '--name',
        'red-wall',
        '--recolour',
        '*=#ff0000',
        '--reference',
        DRUMS,
        '--game',
        'g1',
      ],
      where,
    );
    expect(result.code).toBe(2);
    expect(result.err.join('\n')).toContain(`${DRUMS} rights do not allow style-reference`);
    expect(existsSync(join(cwd, 'assets/model/variants/red-wall.glb'))).toBe(false);
  });
});
