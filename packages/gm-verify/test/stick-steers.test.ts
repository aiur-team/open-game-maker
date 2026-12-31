import { describe, expect, it } from 'vitest';
import { StickSteers } from '../src/qa/stick-steers.js';

/** A seeded random number in [0, 1). */
function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A match on six columns: the pair falls for some pushes, lands, and the next one starts in the middle; a rival plays beside it. */
function match(seed: number, steers: boolean) {
  const rand = random(seed);
  const state = {
    pair: { column: 2, row: 0 },
    rival: { column: 2 },
    tick: 0,
    beat: 0,
    crowd: Array(20).fill(0) as number[],
  };
  return (way: 1 | -1) => {
    state.tick += 1;
    state.beat = [0, 1, 2, 1][state.tick % 4]!;
    state.rival.column = Math.floor(rand() * 6);
    state.crowd = state.crowd.map((at) => at + (rand() < 0.5 ? 1 : -1));
    const { pair } = state;
    pair.row += 1;
    if (pair.row > 13 + rand() * 3) Object.assign(pair, { row: 0, column: 2 });
    else if (steers && pair.row < 13) pair.column = Math.min(5, Math.max(0, pair.column + way));
    return structuredClone(state);
  };
}

function play(seed: number, steers: boolean): string | undefined {
  const search = new StickSteers(random(seed + 9_000));
  const push = match(seed, steers);
  let before = push(1);
  while (!search.over && !search.proof) {
    const after = push(search.way);
    search.push(before, after);
    before = after;
  }
  return search.proof;
}

/** One piece that starts in the middle again after so many pushes, moved by those that work. */
function falling(seed: number, columns: number, fall: number, works: (way: 1 | -1) => boolean): string | undefined {
  const search = new StickSteers(random(seed));
  const middle = columns >> 1;
  let column = middle;
  for (let push = 1; !search.over && !search.proof; push += 1) {
    const before = { column };
    if (push % fall === 0) column = middle;
    else if (works(search.way)) column = Math.min(columns - 1, Math.max(0, column + search.way));
    search.push(before, { column });
  }
  return search.proof;
}

describe('StickSteers', () => {
  it('finds the column of a falling pair, though some pushes do nothing', () => {
    const proofs = Array.from({ length: 200 }, (_, seed) => play(seed, true));
    expect(proofs.filter(Boolean).length).toBeGreaterThan(190);
    expect(proofs[0]).toMatch(/^in \d+ of 20 pushes in random order/);
  });

  /* Two dozen numbers move by themselves in every push: in one series alone some of them would follow by chance. */
  it('proves no dead stick, however much else moves', () => {
    expect(Array.from({ length: 400 }, (_, seed) => play(seed, false)).filter(Boolean).length).toBeLessThan(3);
  });

  it('takes neither the side somebody looks to nor a number that mostly stays for a proof', () => {
    for (const next of [(way: number) => way, (way: number, at: number, push: number) => (push % 3 ? at : at + way)]) {
      const search = new StickSteers(random(5));
      let x = 0;
      for (let push = 0; !search.over && !search.proof; push += 1) {
        const before = { x };
        x = next(search.way, x, push);
        search.push(before, { x });
      }
      expect(search.proof).toBeUndefined();
    }
  });

  /* The pushes of a dead side change nothing and are left out: without a look at each side the other one alone would do. */
  it.each([1, -1] as const)(
    'proves no stick on which only one side works (%i), not with short pieces either',
    (works) => {
      for (const [columns, fall] of [
        [6, 6],
        [10, 8],
        [6, 13],
      ] as const) {
        let [both, one] = [0, 0];
        for (let seed = 0; seed < 300; seed += 1) {
          if (falling(seed, columns, fall, () => true)) both += 1;
          if (falling(seed, columns, fall, (way) => way === works)) one += 1;
        }
        expect(both).toBeGreaterThan(260);
        expect(one).toBe(0);
      }
    },
  );
});
