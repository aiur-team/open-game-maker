import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { run } from '../../../packages/gm-cli/src/cli.js';
import { createApp } from '../src/app/app.js';
import { catalogRoutes, prefix } from '../src/catalog/routes.js';
import { asUser, installUsers, makeDeps } from './helpers.js';
import { publishCatalog } from './publish-catalog.js';

it('returns the same ids in the same order through the API and gm assets search', async () => {
  const root = mkdtempSync(join(tmpdir(), 'catalog-parity-'));
  try {
    cpSync(fileURLToPath(new URL('../../../packages/asset-cards/test/fixtures/library', import.meta.url)), root, {
      recursive: true,
    });
    writeFileSync(
      join(root, 'catalog.json'),
      JSON.stringify({ packs: [{ id: 'kenney-mini-dungeon', title: 'Mini Dungeon', vendor: 'Kenney' }] }),
    );
    const collectionPath = join(root, 'packs/kenney-mini-dungeon/collection.card.json');
    const collection = JSON.parse(readFileSync(collectionPath, 'utf8'));
    collection.title = 'Needle collection';
    collection.collection_info.counts = {};
    writeFileSync(collectionPath, JSON.stringify(collection));
    const cardPath = join(root, 'packs/kenney-mini-dungeon/cards/character-orc.card.json');
    const duplicate = JSON.parse(readFileSync(cardPath, 'utf8'));
    duplicate.id = 't1:kenney-mini-dungeon/orc-champion@2.0';
    duplicate.title = 'Orc Champion';
    duplicate.generation = { method: 'ai', tool: 'fixture generator' };
    writeFileSync(join(root, 'packs/kenney-mini-dungeon/cards/orc-champion.card.json'), JSON.stringify(duplicate));
    const deps = makeDeps();
    installUsers(deps, [
      {
        kind: 'user',
        userId: 'u_parity',
        email: 'parity@example.test',
        displayName: 'Parity',
        platformRole: 'none',
        capability: 'creator',
      },
    ]);
    const app = createApp(deps);
    await publishCatalog(root);
    app.route(prefix, catalogRoutes({ assetsRoot: root }));
    const response = await app.request(
      '/api/catalog/assets?q=orc&kind=model&pack=kenney-mini-dungeon&style=chunky-low-poly&license=CC0-1.0&limit=10',
      { headers: asUser('u_parity') },
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as { assets: { id: string }[] };
    const output: string[] = [];
    const errors: string[] = [];
    const code = await run(
      [
        'assets',
        'search',
        'orc',
        '--kind',
        'model',
        '--pack',
        'kenney-mini-dungeon',
        '--style',
        'chunky-low-poly',
        '--license',
        'CC0-1.0',
        '--json',
      ],
      {
        cwd: root,
        env: { OGM_ASSETS_ROOT: root },
        out: (line) => output.push(line),
        err: (line) => errors.push(line),
      },
    );
    expect({ code, errors }).toEqual({ code: 0, errors: [] });
    expect(output.map((line) => (JSON.parse(line) as { id: string }).id)).toEqual(body.assets.map((asset) => asset.id));
    expect(body.assets.map((asset) => asset.id)).toEqual([
      't1:kenney-mini-dungeon/character-orc@2.0',
      't1:kenney-mini-dungeon/orc-champion@2.0',
    ]);
    const rightsResponse = await app.request('/api/catalog/assets?q=orc&rights=cc0&use=all', {
      headers: asUser('u_parity'),
    });
    expect(rightsResponse.status).toBe(200);
    const rightsBody = (await rightsResponse.json()) as { assets: { id: string }[] };
    const rightsOutput: string[] = [];
    const rightsCode = await run(['assets', 'search', 'orc', '--rights', 'cc0', '--use', 'all', '--json'], {
      cwd: root,
      env: { OGM_ASSETS_ROOT: root },
      out: (line) => rightsOutput.push(line),
      err: (line) => errors.push(line),
    });
    expect(rightsCode).toBe(0);
    expect(rightsBody.assets.length).toBeGreaterThan(0);
    expect(rightsOutput.map((line) => (JSON.parse(line) as { id: string }).id)).toEqual(
      rightsBody.assets.map((asset) => asset.id),
    );
    const invalidRights = await app.request('/api/catalog/assets?rights=unsupported', { headers: asUser('u_parity') });
    expect(invalidRights.status).toBe(400);
    const aiResponse = await app.request(
      '/api/catalog/assets?q=orc&kind=model&pack=kenney-mini-dungeon&aiGenerated=true',
      { headers: asUser('u_parity') },
    );
    const aiBody = (await aiResponse.json()) as { assets: { id: string }[] };
    const aiOutput: string[] = [];
    const aiCode = await run(
      ['assets', 'search', 'orc', '--kind', 'model', '--pack', 'kenney-mini-dungeon', '--ai-generated', '--json'],
      {
        cwd: root,
        env: { OGM_ASSETS_ROOT: root },
        out: (line) => aiOutput.push(line),
        err: (line) => errors.push(line),
      },
    );
    expect(aiCode).toBe(0);
    expect(aiOutput.map((line) => (JSON.parse(line) as { id: string }).id)).toEqual(
      aiBody.assets.map((asset) => asset.id),
    );
    expect(aiBody.assets.map((asset) => asset.id)).toEqual(['t1:kenney-mini-dungeon/orc-champion@2.0']);
    const collectionResponse = await app.request('/api/catalog/assets?q=needle', { headers: asUser('u_parity') });
    const collectionBody = (await collectionResponse.json()) as { assets: { id: string; cardType?: string }[] };
    const collectionOutput: string[] = [];
    const collectionCode = await run(['assets', 'search', 'needle', '--json'], {
      cwd: root,
      env: { OGM_ASSETS_ROOT: root },
      out: (line) => collectionOutput.push(line),
      err: (line) => errors.push(line),
    });
    expect(collectionCode).toBe(0);
    expect(collectionOutput.map((line) => (JSON.parse(line) as { id: string }).id)).toEqual(
      collectionBody.assets.map((asset) => asset.id),
    );
    expect(collectionBody.assets.some((asset) => asset.id === collection.id && asset.cardType === 'collection')).toBe(
      true,
    );
    const allResponse = await app.request('/api/catalog/assets?q=example%20dungeon&use=all', {
      headers: asUser('u_parity'),
    });
    const allBody = (await allResponse.json()) as { assets: { id: string }[] };
    const allOutput: string[] = [];
    const allCode = await run(['assets', 'search', 'example', 'dungeon', '--use', 'all', '--json'], {
      cwd: root,
      env: { OGM_ASSETS_ROOT: root },
      out: (line) => allOutput.push(line),
      err: (line) => errors.push(line),
    });
    expect(allCode).toBe(0);
    expect(allOutput.map((line) => (JSON.parse(line) as { id: string }).id)).toEqual(
      allBody.assets.map((asset) => asset.id),
    );
    expect(allBody.assets.some((asset) => asset.id.includes('example-dungeon-01'))).toBe(true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 180_000);
