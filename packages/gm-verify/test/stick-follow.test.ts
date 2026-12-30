import { describe, expect, it } from 'vitest';
import { heroPlace, reportsHero, StickFollow } from '../src/qa/stick-follow.js';

/** Pushes right and left in turn; `states` gives the state after each push. */
function pushes(states: ((way: 1 | -1, push: number) => unknown)[], needed = 6): StickFollow {
  const follow = new StickFollow(needed);
  follow.from({ hero: { x: 100 }, hp: 9 });
  states.forEach((state, push) => follow.push(push % 2 ? -1 : 1, state(push % 2 ? -1 : 1, push)));
  return follow;
}

describe('StickFollow', () => {
  it('finds the number that goes up and down with the stick', () => {
    let x = 100;
    const walk = (way: number) => ({ hero: { x: (x += way > 0 ? 7 : -5) }, hp: 9 });
    expect(pushes(Array(5).fill(walk)).followed).toBeUndefined();
    x = 100;
    expect(pushes(Array(6).fill(walk)).followed).toBe('.hero.x');
  });

  it('goes on in the next life, where he stands somewhere else', () => {
    const follow = new StickFollow(6);
    for (const start of [100, 20, 300]) {
      follow.from({ hero: { x: start } });
      follow.push(1, { hero: { x: start + 7 } });
      follow.push(-1, { hero: { x: start + 1 } });
    }
    expect(follow.followed).toBe('.hero.x');
  });

  it("takes no menu's highlight for a hero", () => {
    const follow = new StickFollow(6);
    follow.from({ line: 0 });
    for (let push = 0; push < 12; push += 1) follow.push(push % 2 ? -1 : 1, { line: push % 2 ? 0 : 1 });
    expect(follow.followed).toBeUndefined();
  });

  it('finds nothing where he only goes right, or stands still', () => {
    const follow = pushes(
      Array.from({ length: 12 }, () => (_way: number, push: number) => ({ hero: { x: 101 + push } })),
    );
    expect(follow.followed).toBeUndefined();
    expect(follow.share).toBe(0);
    expect(pushes(Array(12).fill(() => ({ hero: { x: 100 } }))).share).toBe(0);
  });

  it.each([
    ['.hero.x', true],
    ['.player.position.z', true],
    ['.players.0.x', true],
    ['.enemies.0.x', false],
    ['.hero.health', false],
    ['.x', false],
  ])('knows a place of the hero: %s %s', (path, hero) => expect(heroPlace(path)).toBe(hero));

  it('knows a game with a hero also while he is dead', () => {
    expect(reportsHero({ save: 'x', hero: null })).toBe(true);
    expect(reportsHero({ world: { players: [] } })).toBe(true);
    expect(reportsHero({ piece: { x: 1 } })).toBe(false);
    expect(reportsHero(undefined)).toBe(false);
  });
});
