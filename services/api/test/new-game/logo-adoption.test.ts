import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { schema } from '@ogm/db';
import { eq } from 'drizzle-orm';
import { expect, it } from 'vitest';

import { newGameContext } from '../../src/new-game/context.js';
import { logoProvenance } from '../../src/new-game/logo-provenance.js';
import { asUser, installUsers, makeApp, makeDeps } from '../helpers.js';
import { brokerReceipt, logoFile, sha } from './provenance-fixtures.js';

it('stores the receipt with the generated option and keeps it out of the creator-facing view', async () => {
  const deps = makeDeps();
  installUsers(deps, [
    {
      kind: 'user',
      userId: 'owner',
      displayName: 'owner',
      email: 'owner@example.test',
      platformRole: 'none',
      capability: 'creator',
    },
  ]);
  const { app } = await makeApp(deps);
  const workspace = (deps.config.newGameLogoWorkspace = join(deps.config.gamesRoot, 'logo-queue'));
  const response = await app.request('/api/v1/new-game/logos', {
    method: 'POST',
    headers: { ...asUser('owner'), 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Lantern Bay' }),
  });
  const { id } = (await response.json()) as { id: string };
  const output = join(workspace, '.gm-mock', 'new-game-logos');
  await mkdir(output, { recursive: true });
  const generated = await logoFile();
  await writeFile(join(output, `${id}-0.png`), generated);
  await writeFile(
    join(workspace, '.gm-mock', 'done', `${id}.json`),
    JSON.stringify({
      ok: true,
      model: 'codex-cli',
      cost_usd: 0,
      receipts: { [`${id}-0.png`]: brokerReceipt(generated) },
    }),
  );
  const view = await (await app.request(`/api/v1/new-game/logos/${id}`, { headers: asUser('owner') })).text();
  expect(JSON.parse(view)).toMatchObject({ status: 'ready', options: [{ index: 0 }] });
  expect(view).not.toMatch(/provenance|mock-report|t1:/u);
  const row = deps.db.select().from(schema.newGameLogoRequests).where(eq(schema.newGameLogoRequests.id, id)).get();
  const [hash] = row!.generated!.hashes;
  expect(row!.generated!.provenance).toEqual([
    expect.objectContaining({
      receipt: expect.objectContaining({ output: expect.objectContaining({ blob: hash }), lineage: 'complete' }),
      candidate: expect.objectContaining({ output: expect.objectContaining({ sha256: sha(generated) }) }),
    }),
  ]);
});

it('gives the New Game agent only the selected option receipt, and drops one that names other bytes', async () => {
  const deps = makeDeps();
  const [game, job, now] = [
    'g_32180000-0000-4000-8000-000000000001',
    'j_32180000-0000-4000-8000-000000000002',
    new Date().toISOString(),
  ];
  deps.db
    .insert(schema.games)
    .values({
      id: game,
      ownerId: 'owner',
      title: 'Lantern Bay',
      slug: 'lantern-bay',
      visibility: 'private',
      githubOwner: 'owner',
      githubRepo: 'game',
      repoVisibility: 'private',
      repoUrl: 'https://github.com/owner/game',
      createdAt: now,
    })
    .run();
  deps.db
    .insert(schema.jobs)
    .values({
      id: job,
      gameId: game,
      branchId: 'main',
      creatorId: 'owner',
      kind: 'new_game',
      complexity: 3,
      state: 'filed',
      start: 'now',
      slot: 'new_game',
      plan: JSON.stringify({ summary: 'Relight the harbour.' }),
      reservation: JSON.stringify({ amountMicroUsd: 1, sizeClass: 'large', confidence: 'low' }),
      hardCapMicroUsd: 1,
      aiurRepo: 'owner/game',
      aiurIssueNumber: 12,
      createdAt: now,
      updatedAt: now,
    })
    .run();
  const generated = [Buffer.from('candidate 0'), Buffer.from('candidate 1')];
  const stored = [Buffer.from('adopted 0'), Buffer.from('adopted 1')];
  const hashes = await Promise.all(stored.map(async (bytes) => (await deps.blobStore.put(bytes, 'image/png')).hash));
  const provenance = generated.map((bytes, i) =>
    logoProvenance({ [`logo-${i}.png`]: brokerReceipt(bytes) }, `logo-${i}.png`, bytes, stored[i]!, false),
  );
  const requestId = '32180000-0000-4000-8000-000000000010';
  deps.db
    .insert(schema.newGameLogoRequests)
    .values({
      id: requestId,
      ownerId: 'owner',
      title: 'Lantern Bay',
      createdAt: now,
      status: 'ready',
      generated: { hashes, source: 'mock-broker/codex-cli', provenance },
    })
    .run();
  const select = async (index: number) => {
    deps.db.update(schema.games).set({ newGameLogo: { requestId, index } }).where(eq(schema.games.id, game)).run();
    return (await newGameContext(deps, job))?.context.logo;
  };
  const logo = await select(1);
  expect(logo?.provenance).toEqual(provenance[1]);
  expect(logo?.provenance?.receipt).toMatchObject({ ai_generated: true, output: { blob: hashes[1] } });
  expect(logo?.provenance?.candidate?.output.sha256).toBe(sha(generated[1]!));
  expect(JSON.stringify(logo)).not.toContain(sha(generated[0]!));
  // A receipt stored against another option's bytes is never handed over as this one's.
  deps.db
    .update(schema.newGameLogoRequests)
    .set({ generated: { hashes, source: 'mock-broker/codex-cli', provenance: [provenance[1], provenance[0]] } })
    .where(eq(schema.newGameLogoRequests.id, requestId))
    .run();
  expect(await select(0)).not.toHaveProperty('provenance');
});
