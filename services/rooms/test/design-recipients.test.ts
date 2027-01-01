import { afterAll, beforeAll, expect, it } from 'vitest';

import { connect, joinOptions, newRoom, startHarness, type Harness } from './helpers.js';

let harness: Harness;

beforeAll(async () => {
  harness = await startHarness();
});

afterAll(async () => {
  await harness.testServer.cleanup();
  await harness.testServer.shutdown();
});

it('sends the changes of a design only to who may edit the game', async () => {
  const room = await newRoom(harness.testServer);
  const owner = await connect(harness.testServer, room, 'owner', 'owner');
  const player = await connect(harness.testServer, room, 'player', 'player');
  const options = await joinOptions(room, 'editor', 'player', { edits: true });
  const editor = await harness.testServer.sdk.joinById(room.roomId, options);
  const heard = [player, editor].map((page) => page.waitForMessage('design.tx'));
  const sent = {
    ...{ branchId: 'main', rev: 7, baseRev: 6, actor: 'owner', kind: 'manual' },
    patches: [{ op: 'replace', path: '/globals/speed', value: 2 }],
  };

  owner.send('design.tx', { tx: sent });
  const [byPlayer, byEditor] = await Promise.all(heard);
  expect(byPlayer.tx).toEqual({ ...byEditor.tx, patches: [] });
  expect(byEditor.tx.patches).toEqual(sent.patches);
});
