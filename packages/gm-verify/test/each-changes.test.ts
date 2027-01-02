import { describe, expect, it } from 'vitest';
import { SideEffects, stateLook, type StateLook } from '../src/qa/side-effects.js';
import { padRepeated, padVerdict, type Moves, type Pad } from './each-play-fixture.js';
import { clock, inVirtualClock, type Game } from './input-play-fixture.js';

const puzzle: Game = {
  ...{ burst: 20, gapMs: 1_500, roundMs: 3_600_000, restartMs: 12_000, answer: 0 },
  ...{ state: true, pieces: true },
};
const side =
  (by: number): Moves =>
  (piece) =>
    void (piece.column = Math.min(5, Math.max(0, piece.column + by)));
const lower =
  (by: number): Moves =>
  (piece) =>
    void (piece.row += by);
const turn: Moves = (piece) => void (piece.turn = (piece.turn + 1) % 4);
const good: Pad = {
  'move.left': side(-1),
  'move.right': side(1),
  'move.down': lower(3_000),
  turn,
};
const says = { 'move.left': ['piece.column'], 'move.right': ['piece.column'], 'move.down': ['piece.row'] };
const lands = { ...says, 'move.down': ['piece.row', 'piece.id', 'board'] };
const alsoColumn = '"move.down" also changed piece.column from ';
/** The game of the ticket: down lowers the piece and moves it one column to the side. */
const slips: Pad = {
  ...good,
  'move.down': (piece) => {
    lower(1_000)(piece);
    side(1)(piece);
  },
};

describe('a control changes only what the game says (#4896)', () => {
  inVirtualClock();

  it('fails the game whose down also moves the piece sideways, with both values', async () => {
    for (let seed = 1; seed <= 20; seed += 1)
      expect(await padVerdict(seed, puzzle, slips, {}, 1, {}, says)).toMatch(
        /^fail: "move\.down" also changed piece\.column from (?:0 to 1|1 to 2|2 to 3|3 to 4|4 to 5): make it change only piece\.row, or add piece\.column to inputs\.changes$/u,
      );
  });

  it('says nothing of it where the game does not declare it', async () => {
    expect(await padRepeated(1, puzzle, slips)).toMatch(/^pass: each control by itself changed the game: [^;]+$/u);
  });

  it('fails it in brief rounds too', async () => {
    for (const roundMs of [5_000, 10_000])
      for (let seed = 1; seed <= 20; seed += 1)
        expect(await padRepeated(seed, { ...puzzle, roundMs }, slips, says)).toContain(alsoColumn);
  });

  /* A piece that lands by itself changes the column too, as the next one starts in the middle. */
  it.each<[string, Game, Pad, object]>([
    ['whose down lowers the piece', puzzle, good, says],
    ['in rounds of 10 s', { ...puzzle, roundMs: 10_000 }, good, says],
    ['on a slow host', { ...puzzle, frameMs: 400, stateMs: 300 }, good, says],
    ['whose down lands each piece', puzzle, { ...good, 'move.down': lower(20_000) }, lands],
  ])('does not fail a good game %s, and hardly lengthens its check', async (_how, game, pad, changes) => {
    let [faults, twice, ms, before] = [0, 0, 0, 0];
    for (let seed = 1; seed <= 100; seed += 1) {
      await padVerdict(seed, game, pad);
      before += clock;
      const first = await padVerdict(seed, game, pad, {}, 1, {}, changes);
      ms += clock;
      if (!first.startsWith('fail')) continue;
      faults += 1;
      if ((await padVerdict(seed + 1_000, game, pad, {}, 2, {}, changes)).startsWith('fail')) twice += 1;
    }
    /* A fault counts once a second play says so too. */
    expect(twice).toBe(0);
    expect(faults).toBeLessThanOrEqual(3);
    expect(ms).toBeLessThan(1.25 * before);
  });

  it('judges a control at the other moment of its declaration', async () => {
    const pad: Pad = { ...slips, opens: turn };
    const shut = { 'move.down': { when: 'the piece rests', then: 'host:opens' } };
    expect(await padVerdict(1, puzzle, pad, shut, 2, {}, says)).toContain(`fail: ${alsoColumn}`);
    expect(await padVerdict(1, puzzle, { ...pad, 'move.down': good['move.down']! }, shut, 2, {}, says)).toMatch(
      /^pass.*works after host:opens$/u,
    );
  });

  it('says what it could not check', async () => {
    const plain: Pad = { 'move.left': 'answers', 'move.down': 'answers', pause: 'leaves' };
    const blind = await padVerdict(1, { ...puzzle, state: false, burst: 0 }, plain, {}, 1, {}, says);
    expect(blind).toContain('; not checked what "move.left", "move.down" may change: the game reports no state');
    const wrong = { ...says, turn: ['piece.turn', 'piece.spin'] };
    expect(await padVerdict(1, puzzle, good, {}, 1, {}, wrong)).toMatch(
      /^pass.*; not checked what "turn" may change: the game's state never had piece\.spin$/u,
    );
    const pausing = await padVerdict(
      1,
      puzzle,
      { ...good, pause: 'leaves' },
      {},
      1,
      {},
      { ...says, pause: ['paused'] },
    );
    expect(pausing).toMatch(/^pass.*; not checked what "pause" may change: too few presses in play to tell$/u);
    const never = { 'move.down': { when: 'ever' } };
    expect(await padVerdict(1, puzzle, { ...good, 'move.down': 'nothing' }, never, 1, {}, says)).toMatch(
      /^pass.*; not checked what "move\.down" may change: too few presses in play to tell/u,
    );
  });
});

describe('the fields beside those a control may change', () => {
  const sample = (state: object) => ({ tick: 0, state });
  const look = (before: object, after: object) => stateLook([sample(before), sample(before)], sample(after))!;
  const still = look({ x: 1 }, { x: 1 });
  const played = (press: StateLook, presses: number, waits: StateLook[] = Array.from({ length: 15 }, () => still)) => {
    const effects = new SideEffects();
    for (const wait of waits) effects.add(undefined, wait);
    for (let time = 0; time < presses; time += 1) effects.add('down', press);
    return effects;
  };

  it('takes a name for all below it, and needs no numbers of lists', () => {
    const press = look({ piece: { row: 1 }, board: [[0, 0]] }, { piece: { row: 2 }, board: [[0, 1]] });
    expect(played(press, 8).fault('down', ['piece', 'board'])).toBeUndefined();
    expect(played(press, 8).fault('down', ['piece.row', 'board.0.1'])).toBeUndefined();
    /* `piece.ro` is another field than `piece.row`. */
    expect(played(press, 8).fault('down', ['piece.ro', 'board'])).toContain('also changed piece.row from 1 to 2');
    expect(played(press, 8).fault('down', ['piece'])).toBe(
      '"down" also changed board.0.1 from 0 to 1: make it change only piece, or add board to inputs.changes',
    );
  });

  it('names a field that comes or goes', () => {
    const press = look({ x: 1 }, { x: 2, note: 'hi' });
    expect(played(press, 8).fault('down', ['x'])).toContain('also changed note from nothing to "hi"');
  });

  it('needs more than a few strange looks', () => {
    const press = look({ x: 1, y: 1 }, { x: 2, y: 2 });
    expect(played(press, 3).fault('down', ['x'])).toBeUndefined();
    expect(played(press, 3).suspects('down', ['x'])).toBe(true);
    expect(played(press, 8).fault('down', ['x'])).toContain('also changed y');
  });

  it('leaves to a person what the game changes by itself too', () => {
    const waits = [look({ y: 1 }, { y: 2 }), ...Array.from({ length: 14 }, () => still)];
    const effects = played(look({ x: 1, y: 1 }, { x: 2, y: 2 }), 8, waits);
    expect(effects.fault('down', ['x'])).toBeUndefined();
    expect(effects.doubt('down', ['x'])).toBe(
      '"down" may also change y: it changed with 8 of 8 presses, but perhaps by itself',
    );
  });
});
