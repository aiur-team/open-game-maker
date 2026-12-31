import { type Check, fill, must, same, SETTLE_MS, startMatch, statusOf, withManifest } from './check.js';
import type { MakeLab } from './lab.js';
import { BAD_LINK } from './network.js';
import { manifest, numbered, record, values } from './session-lab.js';

/** What an engine relies on that brings its own network code and ignores the answer of a send. Part of `sessionChecks`. */
export function engineChecks(makeLab: MakeLab): Check[] {
  return [...receivers(makeLab), ...holding(makeLab), ...games(makeLab)];
}

/** Such an engine sends one packet to each player and never one to all. */
function receivers(makeLab: MakeLab): Check[] {
  return [
    {
      name: 'counts the rate for each receiver, and a message to all for every one of them',
      async run() {
        const lab = makeLab(manifest);
        const players = await fill(lab, 3);
        await startMatch(lab, players);
        const heard = players.map((player) => record(player, 'message'));
        const { session } = players[0]!;
        for (let value = 0; value < 60; value += 1) {
          for (const to of [1, 2])
            must(session.send('places', numbered(value), { to, key: value }).ok, `message ${value} to seat ${to}`);
        }
        same(session.send('places', numbered(60), { to: 1 }).ok, false, 'the 61st to one seat');
        same(session.send('places', numbered(60)).ok, false, 'one more to all');
        await lab.run(SETTLE_MS);
        same(
          heard.map(({ length }) => length),
          [0, 60, 60],
          'how many messages each player got',
        );
      },
    },
    {
      name: 'replaces a newest-wins message only by one to the same receiver',
      async run() {
        const lab = makeLab(manifest, { link: { delayMs: 40, jitterMs: 80, lossPct: 0 } });
        const players = await fill(lab, 3);
        await startMatch(lab, players);
        const heard = players.map((player) => record(player, 'message'));
        const rounds = Array.from({ length: 40 }, (_, round) => round);
        for (const round of rounds) {
          for (const to of [1, 2]) players[0]!.session.send('places', numbered(round), { to });
          await lab.run(300);
        }
        for (const seat of [1, 2]) same(values(heard[seat]!), rounds, `the messages of seat ${seat}`);
      },
    },
    {
      name: 'hears the next player of a seat as well as the one before',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        for (let value = 0; value < 20; value += 1) second!.session.send('places', numbered(value));
        await lab.run(SETTLE_MS);
        first!.session.requestEnd();
        second!.session.leave();
        await lab.run(SETTLE_MS);
        const next = await lab.join('next');
        must(next.ok && next.player.session.mySeat === 1, 'the seat is not free after the match');
        await startMatch(lab, [first!, next.player]);
        const heard = record(first!, 'message');
        next.player.session.send('places', numbered(1));
        await lab.run(SETTLE_MS);
        same(values(heard), [1], 'the first message of the new player');
      },
    },
  ];
}

function holding(makeLab: MakeLab): Check[] {
  return [
    {
      name: 'holds reliable messages over the rate for a moment, in order, and refuses only what is beyond',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const heard = record(second!, 'message');
        const ends: number[] = [];
        second!.session.on('end', () => ends.push(heard.length));
        const sent = Array.from({ length: 120 }, (_, value) => value);
        for (const value of sent) must(first!.session.send('hits', numbered(value)).ok, `message ${value} was refused`);
        same(first!.session.send('hits', numbered(120)), { ok: false, why: 'too-fast' }, 'the 121st at once');
        first!.session.requestEnd();
        await lab.run(3 * SETTLE_MS);
        same(values(heard), sent, 'the messages');
        same(ends, [120], 'how many messages came before the end');
      },
    },
    {
      name: 'lets no reliable message overtake a held one',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const heard = record(second!, 'message');
        const sent = Array.from({ length: 130 }, (_, value) => value);
        for (const value of sent) {
          must(first!.session.send('hits', numbered(value)).ok, `message ${value} was refused`);
          /* Not a divisor of a second, so that a place becomes free just before the next message. */
          await lab.run(13);
        }
        await lab.run(3 * SETTLE_MS);
        same(values(heard), sent, 'the messages');
      },
    },
    {
      name: 'delivers the last reliable words of a player before the news that the seat is given up',
      async run() {
        const lab = makeLab(manifest, { link: { ...BAD_LINK, lossPct: 10 } });
        const players = await fill(lab, 3);
        await startMatch(lab, players);
        const story: string[] = [];
        players[0]!.session.on('message', () => story.push('word'));
        players[0]!.session.on('seats', (seats) => {
          if (seats[2]?.status === 'given-up') story.push('gone');
        });
        for (let value = 0; value < 5; value += 1) players[2]!.session.send('hits', numbered(value));
        players[2]!.session.leave();
        await lab.run(3 * SETTLE_MS);
        same(story, [...Array.from({ length: 5 }, () => 'word'), 'gone'], 'the order');
      },
    },
  ];
}

function games(makeLab: MakeLab): Check[] {
  return [
    {
      name: 'lets nobody new in while the leader refuses newcomers, but everybody back',
      async run() {
        const lab = makeLab(withManifest(manifest, { lateJoin: 'play' }));
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const refused = { ok: false, why: 'match-running' };
        first!.session.refuseNewcomers(true);
        await lab.run(SETTLE_MS);
        second!.session.refuseNewcomers(false);
        await lab.run(SETTLE_MS);
        same(await lab.join('late'), refused, 'a newcomer, although a player who does not lead allowed it');
        second!.cut();
        await lab.run(SETTLE_MS);
        second!.restore();
        await lab.run(SETTLE_MS);
        same(statusOf(first!.session, 1), 'here', 'the seat of a player who comes back');
        first!.session.refuseNewcomers(false);
        await lab.run(SETTLE_MS);
        const later = await lab.join('later');
        must(later.ok, 'nobody gets in although the leader allows it again');
        first!.session.refuseNewcomers(true);
        await lab.run(SETTLE_MS);
        first!.session.requestEnd();
        await lab.run(SETTLE_MS);
        second!.session.leave();
        await lab.run(SETTLE_MS);
        await startMatch(lab, [first!, later.player]);
        must((await lab.join('last')).ok, 'the refusal holds in the next match');
      },
    },
    {
      name: 'says whose game takes messages: not before it has loaded, and not after a break until it has again',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const open = () => first!.session.seats.slice(0, 2).map(({ gameOpen }) => gameOpen);
        same(open(), [false, false], 'at the start');
        for (const { session } of [first!, second!]) session.gameOpened();
        await lab.run(SETTLE_MS);
        same(open(), [true, true], 'with both games loaded');
        second!.cut();
        await lab.run(SETTLE_MS);
        same(open(), [true, false], 'during the break');
        second!.restore();
        await lab.run(SETTLE_MS);
        same([statusOf(first!.session, 1), ...open()], ['here', true, false], 'back, but not loaded');
        second!.session.gameOpened();
        await lab.run(SETTLE_MS);
        same(open(), [true, true], 'loaded again');
        first!.session.requestEnd();
        await lab.run(SETTLE_MS);
        same(open(), [false, false], 'after the match');
      },
    },
  ];
}
