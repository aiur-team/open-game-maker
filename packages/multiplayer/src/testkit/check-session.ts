import { MULTIPLAYER_VERSION, type MultiplayerManifest } from '../manifest.js';
import type { Message } from '../channels.js';
import type { SessionEvents } from '../session.js';
import { type Check, fill, must, same, SETTLE_MS, startMatch, statusOf, withManifest } from './check.js';
import type { LabPlayer, MakeLab } from './lab.js';
import { BAD_LINK } from './network.js';

const HOLD_SECONDS = 10;
const LEADER_SECONDS = 2;

const manifest: MultiplayerManifest = {
  version: 1,
  seats: { min: 2, max: 3 },
  play: {
    way: 'one-leads',
    stepsPerSecond: 60,
    snapshotsPerSecond: 20,
    whenLeaderLeaves: 'hand-over',
    leaderAwaySeconds: LEADER_SECONDS,
    whenPlayerAway: 'play-on',
  },
  lateJoin: 'refuse',
  holdSeatSeconds: HOLD_SECONDS,
  channels: {
    hits: { delivery: 'reliable-ordered', maxBytes: 8, perSecond: 60 },
    places: { delivery: 'newest-wins', maxBytes: 8, perSecond: 60 },
  },
};
const endsWithLeader = withManifest(manifest, { play: { ...manifest.play, whenLeaderLeaves: 'end-match' } as never });

function record<Name extends keyof SessionEvents>({ session }: LabPlayer, name: Name): SessionEvents[Name][] {
  const events: SessionEvents[Name][] = [];
  session.on(name, (event) => events.push(event));
  return events;
}

const values = (messages: readonly Message[]) => messages.map(({ data }) => data[0]! * 256 + data[1]!);
const numbered = (value: number) => Uint8Array.of(value >> 8, value & 255);

/** What every room, and every shim in front of one, has to do. It needs no game. */
export function sessionChecks(makeLab: MakeLab): Check[] {
  return [...joining(makeLab), ...messages(makeLab), ...pausing(makeLab), ...comingBack(makeLab), ...leading(makeLab)];
}

function joining(makeLab: MakeLab): Check[] {
  return [
    {
      name: 'gives everybody the lowest free seat, and refuses when the room is full',
      async run() {
        const lab = makeLab(manifest);
        const players = await fill(lab, 3);
        same(
          players.map(({ session }) => session.mySeat),
          [0, 1, 2],
          'the seats',
        );
        same(await lab.join('one too many'), { ok: false, why: 'room-full' }, 'the fourth player');
      },
    },
    {
      name: 'refuses another version of the module',
      async run() {
        const answer = await makeLab(manifest).join('old', { version: MULTIPLAYER_VERSION + 1 });
        same(answer, { ok: false, why: 'version-mismatch' }, 'the answer');
      },
    },
    {
      name: 'starts only with enough players who are all ready, and tells everybody the same',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        first!.session.setReady(true);
        first!.session.requestStart();
        await lab.run(SETTLE_MS);
        must(first!.session.match === null, 'the match started although one player was not ready');
        await startMatch(lab, [first!, second!]);
        same(second!.session.match, first!.session.match, 'the match');
        same([first!.session.leader, second!.session.leader], [0, 0], 'the leader');
        same(second!.session.clock().step, first!.session.clock().step, 'the step');
      },
    },
    {
      name: 'does with a late player what the manifest says',
      async run() {
        for (const [lateJoin, expected] of [
          ['refuse', 'match-running'],
          ['watch', null],
          ['play', 2],
        ] as const) {
          const lab = makeLab(withManifest(manifest, { lateJoin }));
          await startMatch(lab, await fill(lab, 2));
          const answer = await lab.join('late');
          same(answer.ok ? answer.player.session.mySeat : answer.why, expected, `lateJoin ${lateJoin}`);
          await lab.run(SETTLE_MS);
          if (answer.ok) must(answer.player.session.match !== null, `lateJoin ${lateJoin}: no match`);
        }
      },
    },
  ];
}

function messages(makeLab: MakeLab): Check[] {
  return [
    {
      name: 'delivers every reliable message once and in order on a bad line',
      async run() {
        const lab = makeLab(manifest, { link: { ...BAD_LINK, lossPct: 10 } });
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const heard = record(second!, 'message');
        const sent = Array.from({ length: 200 }, (_, index) => index);
        for (const value of sent) {
          must(first!.session.send('hits', numbered(value)).ok, `message ${value} was refused`);
          await lab.run(20);
        }
        await lab.run(5_000);
        same(values(heard), sent, 'the messages');
        must(
          heard.every(({ from }) => from === 0),
          'a message names the wrong seat',
        );
      },
    },
    {
      name: 'never delivers an older newest-wins message after a newer one, and keeps keys apart',
      async run() {
        const lab = makeLab(manifest, { link: { delayMs: 40, jitterMs: 80, lossPct: 10 } });
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const heard = record(second!, 'message');
        for (let value = 0; value < 400; value += 1) {
          first!.session.send('places', numbered(value), { key: value % 2 });
          await lab.run(20);
        }
        await lab.run(SETTLE_MS);
        for (const key of [0, 1]) {
          const got = values(heard).filter((value) => value % 2 === key);
          must(got.length > 100, `key ${key}: only ${got.length} of 200 messages arrived`);
          must(
            got.every((value, index) => index === 0 || value > got[index - 1]!),
            `key ${key}: an old message came after a newer one`,
          );
        }
      },
    },
    {
      name: 'delivers to the leader or to one seat alone',
      async run() {
        const lab = makeLab(manifest);
        const players = await fill(lab, 3);
        await startMatch(lab, players);
        const heard = players.map((player) => record(player, 'message'));
        players[1]!.session.send('hits', numbered(1), { to: 'leader' });
        players[1]!.session.send('hits', numbered(2), { to: 2 });
        players[1]!.session.send('hits', numbered(3));
        await lab.run(SETTLE_MS);
        same(heard.map(values), [[1, 3], [], [2, 3]], 'the messages of each player');
      },
    },
    {
      name: 'refuses what is too large, too fast, unknown or outside a match, and says why',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        const why = (channel: string, bytes: number) => {
          const result = first!.session.send(channel, new Uint8Array(bytes));
          return result.ok ? 'sent' : result.why;
        };
        same(why('hits', 1), 'no-match', 'in the lobby');
        await startMatch(lab, [first!, second!]);
        same(why('hits', 9), 'too-large', 'nine bytes');
        same(why('nothing', 1), 'unknown-channel', 'an unknown channel');
        const answers = Array.from({ length: 61 }, () => why('hits', 1));
        same([answers[59], answers[60]], ['sent', 'too-fast'], 'the 60th and the 61st in one second');
        await lab.run(SETTLE_MS + 1);
        same(why('hits', 1), 'sent', 'a second later');
      },
    },
  ];
}

function pausing(makeLab: MakeLab): Check[] {
  return [
    {
      name: 'stops everybody at one step and goes on from it',
      async run() {
        const lab = makeLab(manifest, { link: BAD_LINK });
        const players = await fill(lab, 3);
        await startMatch(lab, players);
        const pauses = players.map((player) => record(player, 'pause'));
        const resumes = players.map((player) => record(player, 'resume'));
        players[1]!.session.requestPause();
        await lab.run(3_000);
        const step = pauses[0]![0]?.step;
        must(step !== undefined, 'nobody paused');
        for (const [index, { session }] of players.entries()) {
          same(pauses[index], [{ step, by: 1 }], `player ${index}`);
          same(session.clock().step, step, `the step of player ${index}`);
        }
        players[2]!.session.requestResume();
        await lab.run(3_000);
        same(resumes[0], [], 'a player who did not pause ended the pause');
        players[1]!.session.requestResume();
        await lab.run(3_000);
        for (const [index, { session }] of players.entries()) {
          same(resumes[index]!.length, 1, `player ${index}: how often it went on`);
          must(session.clock().step > step, `player ${index} still stands`);
        }
      },
    },
    {
      name: 'waits for a missing player when the manifest says so',
      async run() {
        const play = { ...manifest.play, whenPlayerAway: 'pause' } as never;
        const lab = makeLab(withManifest(manifest, { play }));
        const players = await fill(lab, 2);
        await startMatch(lab, players);
        players[1]!.cut();
        await lab.run(3_000);
        must(players[0]!.session.paused, 'the match goes on without the missing player');
        players[1]!.restore();
        await lab.run(3_000);
        must(!players[0]!.session.paused, 'the match does not go on');
        must(!players[1]!.session.paused, 'the match does not go on for the player who is back');
      },
    },
  ];
}

function comingBack(makeLab: MakeLab): Check[] {
  return [
    {
      name: 'gives a player who comes back in time the same seat and the running match',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const starts = record(second!, 'start');
        const early: unknown[] = [];
        second!.session.on('connection', ({ connected }) => {
          if (connected) early.push(second!.session.send('hits', numbered(0)));
        });
        second!.cut();
        await lab.run(SETTLE_MS);
        same(statusOf(first!.session, 1), 'away', 'the seat');
        same(
          second!.session.send('hits', numbered(1)),
          { ok: false, why: 'not-connected' },
          'a message without a line',
        );
        await lab.run((HOLD_SECONDS - 3) * 1_000);
        second!.restore();
        await lab.run(SETTLE_MS);
        same(statusOf(first!.session, 1), 'here', 'the seat afterwards');
        same(early, [{ ok: false, why: 'not-connected' }], 'a message after the return and before the start');
        same(starts.length, 1, 'how often the match was announced to the player who is back');
        const heard = record(first!, 'message');
        second!.session.send('hits', numbered(7));
        await lab.run(SETTLE_MS);
        same(values(heard), [7], 'a message after the return');
      },
    },
    {
      name: 'gives the seat up when nobody comes back, and shuts out who comes too late',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const closed = record(second!, 'closed');
        second!.cut();
        await lab.run((HOLD_SECONDS + 1) * 1_000);
        same(statusOf(first!.session, 1), 'given-up', 'the seat');
        second!.restore();
        await lab.run(SETTLE_MS);
        same(closed, [{ why: 'too-late' }], 'what the late player hears');
        first!.session.requestEnd();
        await lab.run(SETTLE_MS);
        same(statusOf(first!.session, 1), 'empty', 'the seat after the match');
      },
    },
    {
      name: 'tells a player who comes back that the match is over',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const ends = record(second!, 'end');
        second!.cut();
        await lab.run(SETTLE_MS);
        first!.session.requestEnd();
        await lab.run(SETTLE_MS);
        second!.restore();
        await lab.run(SETTLE_MS);
        same(
          ends.map(({ why }) => why),
          ['finished'],
          'the end',
        );
        await startMatch(lab, [first!, second!]);
        same(second!.session.match, first!.session.match, 'the next match');
      },
    },
  ];
}

function leading(makeLab: MakeLab): Check[] {
  return [
    {
      name: 'hands the lead over, and not back',
      async run() {
        const lab = makeLab(manifest);
        const players = await fill(lab, 3);
        await startMatch(lab, players);
        const leaders = record(players[2]!, 'leader');
        players[0]!.cut();
        await lab.run((LEADER_SECONDS + 1) * 1_000);
        same(leaders, [{ seat: 1, previous: 0 }], 'the change');
        players[0]!.restore();
        await lab.run(SETTLE_MS);
        same(
          players.map(({ session }) => session.leader),
          [1, 1, 1],
          'the leader for everybody',
        );
        players[1]!.session.leave();
        await lab.run(SETTLE_MS);
        same(leaders.at(-1), { seat: 0, previous: 1 }, 'the change when the leader leaves on purpose');
      },
    },
    {
      name: 'ends the match with a reason when the lead cannot be handed over',
      async run() {
        const lab = makeLab(endsWithLeader);
        const players = await fill(lab, 3);
        await startMatch(lab, players);
        const ends = players.map((player) => record(player, 'end'));
        players[0]!.session.leave();
        await lab.run(SETTLE_MS);
        for (const index of [1, 2])
          same(
            ends[index]!.map(({ why }) => why),
            ['leader-left'],
            `player ${index}`,
          );
        await startMatch(lab, players.slice(1));
        must(players[1]!.session.leader === 1, 'the next match has the wrong leader');
      },
    },
    {
      name: 'takes the word that the game is over from the leader alone',
      async run() {
        const lab = makeLab(manifest);
        const [first, second] = await fill(lab, 2);
        await startMatch(lab, [first!, second!]);
        const ends = record(second!, 'end');
        second!.session.requestEnd();
        await lab.run(SETTLE_MS);
        same(ends, [], 'the end');
        first!.session.requestEnd();
        await lab.run(SETTLE_MS);
        same(
          ends.map(({ why }) => why),
          ['finished'],
          'the end',
        );
      },
    },
  ];
}
