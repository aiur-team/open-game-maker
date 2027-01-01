import type { HostApi } from '@ogm/contracts';
import { describe, expect, it } from 'vitest';

import { defaultDesign, designSchema, game, getGameContext } from '../src/game.js';
import { PLAYER_HEIGHT, stepSimulation } from '../src/state.js';

describe('2D editor contract', () => {
  it('places and moves an editor platform, and projects against the current camera', async () => {
    const doc = structuredClone(defaultDesign) as unknown as { entities: Record<string, unknown> };
    doc.entities.editor_platform = {
      id: 'editor_platform',
      prefab: 'platform',
      level: 'main',
      origin: 'creator',
      props: { pose: { position: [500, 300, 0], rotation: [0, 0, 0] } },
    };
    const design = designSchema.parse(doc);
    const instance = await game.mount({} as HostApi, design);
    getGameContext().view = { screenToWorld: () => [500, 300], worldToScreen: () => ({ x: 50, y: 30 }) };
    expect(instance.pick?.(0.5, 0.3)).toContainEqual({ id: 'editor_platform', kind: 'entity' });
    expect(instance.screenToWorld?.(0.5, 0.3)).toEqual([500, 300, 0]);
    const moved = structuredClone(design);
    moved.entities.editor_platform!.props.pose!.position = [600, 250, 0];
    instance.applyDesign(moved, [
      {
        op: 'replace',
        path: ['entities', 'editor_platform', 'props', 'pose'],
        value: moved.entities.editor_platform!.props.pose,
      },
    ]);
    expect(getGameContext().state.platforms.find((item) => item.id === 'editor_platform')).toMatchObject({
      x: 600,
      y: 250,
    });
    instance.dispose();
  });

  it('stands on a platform as soon as it is placed', async () => {
    const instance = await game.mount({} as HostApi, designSchema.parse(structuredClone(defaultDesign)));
    const { state } = getGameContext();
    const player = state.players.get(0)!;
    player.pos = { x: 500, y: 100 };
    const next = structuredClone(defaultDesign) as unknown as { entities: Record<string, unknown> };
    /* A height that does not add up exactly in binary. */
    const pose = { position: [500, 300.1, 0], rotation: [0, 0, 0] };
    next.entities.placed = { id: 'placed', prefab: 'platform', level: 'main', origin: 'creator', props: { pose } };
    const value = next.entities.placed;
    instance.applyDesign(designSchema.parse(next), [{ op: 'add', path: ['entities', 'placed'], value }]);
    for (let step = 0; step < 120; step += 1) stepSimulation(state, defaultDesign, 1 / 60);
    expect(player.onGround).toBe(true);
    expect(player.pos.y + PLAYER_HEIGHT).toBeCloseTo(300.1, 9);
    instance.dispose();
  });
});
