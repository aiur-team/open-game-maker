import { describe, expect, it, vi } from 'vitest';
import { layeredSprite, SpriteActor } from './sprite-actor.js';

describe('SpriteActor', () => {
  it('plays variable frame durations and loops', () => {
    const sprite = { setFrame: vi.fn() } as unknown as ConstructorParameters<typeof SpriteActor>[0];
    const actor = new SpriteActor(sprite);
    actor.play('walk', [4, 5], [2, 1]);
    actor.update();
    expect(sprite.setFrame).toHaveBeenLastCalledWith(4);
    actor.update();
    expect(sprite.setFrame).toHaveBeenLastCalledWith(5);
    actor.update();
    expect(sprite.setFrame).toHaveBeenLastCalledWith(4);
  });

  it('holds its frame during hit-stop until elapsed time expires', () => {
    const sprite = { setFrame: vi.fn() } as unknown as ConstructorParameters<typeof SpriteActor>[0];
    const actor = new SpriteActor(sprite);
    actor.play('walk', [0, 1], [1, 1]);
    actor.freeze(80);
    actor.update();
    expect(sprite.setFrame).toHaveBeenCalledTimes(1);
    actor.advanceFreeze(80);
    actor.update();
    expect(sprite.setFrame).toHaveBeenLastCalledWith(1);
  });

  it('keeps the displayed frame while sync changes the pending sequence during hit-stop', () => {
    const setFrame = vi.fn();
    const actor = new SpriteActor({ setFrame } as never);
    actor.play('walk', [0, 1], [1, 1]);
    actor.freeze(50);
    actor.play('attack', [8, 9], [2, 2], false);
    expect(setFrame).toHaveBeenLastCalledWith(0);
    actor.advanceFreeze(50);
    expect(setFrame).toHaveBeenLastCalledWith(8);
  });

  it('holds a non-looping sequence on its final frame', () => {
    const sprite = { setFrame: vi.fn() } as unknown as ConstructorParameters<typeof SpriteActor>[0];
    const actor = new SpriteActor(sprite);
    actor.play('die', [8, 9], [1, 1], false);
    actor.update(8);
    expect(sprite.setFrame).toHaveBeenLastCalledWith(9);
    actor.update(8);
    expect(sprite.setFrame).toHaveBeenCalledTimes(2);
  });

  it('preserves progress when facing remaps frames and supports absolute-time seeking', () => {
    const sprite = { setFrame: vi.fn() } as unknown as ConstructorParameters<typeof SpriteActor>[0];
    const actor = new SpriteActor(sprite);
    actor.play('walk', [0, 1, 2], [2, 2, 2]);
    actor.update(3);
    actor.play('walk', [10, 11, 12], [2, 2, 2]);
    expect(sprite.setFrame).toHaveBeenLastCalledWith(11);
    actor.seek('walk', [20, 21, 22], [2, 2, 2], true, 5);
    expect(sprite.setFrame).toHaveBeenLastCalledWith(22);
  });

  it('rejects sub-tick durations and unsafe tick batches', () => {
    const actor = new SpriteActor({ setFrame: vi.fn() } as never);
    expect(() => actor.play('bad', [0], [0.5])).toThrow(/at least one tick/);
    expect(() => actor.update(Number.MAX_SAFE_INTEGER + 1)).toThrow(/safe integer/);
  });

  it('fast-forwards a very large looping tick batch by cycle duration', () => {
    const setFrame = vi.fn();
    const sprite = { setFrame } as unknown as ConstructorParameters<typeof SpriteActor>[0];
    const actor = new SpriteActor(sprite);
    actor.play('walk', [0, 1], [2, 3]);
    actor.update(Number.MAX_SAFE_INTEGER);
    expect([0, 1]).toContain(setFrame.mock.lastCall?.[0]);
  });
});

describe('layeredSprite', () => {
  it('groups body and gear in order and aligns their local positions', () => {
    const container = {};
    const base = { x: 12, y: 24, setPosition: vi.fn(), scene: { add: { container: vi.fn(() => container) } } };
    const helmet = { setPosition: vi.fn() };
    const sword = { setPosition: vi.fn() };
    layeredSprite(base as never, helmet as never, sword as never);
    expect(base.scene.add.container).toHaveBeenCalledWith(12, 24, [base, helmet, sword]);
    expect(base.setPosition).toHaveBeenCalledWith(0, 0);
    expect(helmet.setPosition).toHaveBeenCalledWith(0, 0);
    expect(sword.setPosition).toHaveBeenCalledWith(0, 0);
  });
});
