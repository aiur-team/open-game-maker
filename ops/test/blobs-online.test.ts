import { strict as assert } from 'node:assert';
import { createServer } from 'node:net';
import { connect, type Socket } from 'node:net';
import { test } from 'node:test';

import { openLink } from '../bin/blobs-online-link.ts';
import { bodyHeight } from '../bin/blobs-online-match.ts';
import { agreement, landings, type View } from '../bin/blobs-online-play.ts';
import { Blocked, exitCode, Fault, judge, Late, slowest, verdict } from '../bin/blobs-online-report.ts';

const view = (over: Partial<View>): View => ({
  screen: null,
  heading: '',
  reason: '',
  sides: [],
  connection: '',
  attacks: [],
  sums: {},
  fps: [],
  ...over,
});

test('a wrong thing on screen fails even on a slow machine, a wait that ran out does not', () => {
  assert.equal(judge(new Fault('two winners'), 3).result, 'fail');
  assert.equal(judge(new Late('an attack', 'none', 75, false), 60).result, 'fail');
  assert.equal(judge(new Late('an attack', 'none', 75, false), 3).result, 'inconclusive');
  assert.equal(judge(new Late('an attack', 'none', 9, true), 60).result, 'inconclusive');
  assert.equal(judge(new Blocked('no session'), 60).result, 'inconclusive');
  assert.match(judge(new Late('an attack', 'none', 75, false), 60).detail, /expected an attack; after 75 s saw none/u);
});

test('a browser error never brings an address or an invitation into the report', () => {
  const error = new Error('locator.click: Timeout 60000ms exceeded.\nhttps://app.test/join/secret-code');
  assert.deepEqual(judge(error, 60), { result: 'fail', detail: 'locator.click: Timeout 60000ms exceeded' });
  assert.equal(judge(new Error('page.goto: net::ERR at https://app.test/join/x'), 60).detail.includes('join'), false);
});

test('only a run in which every step passed is a pass', () => {
  const [pass, fail, unsure] = [{ result: 'pass' }, { result: 'fail' }, { result: 'inconclusive' }] as const;
  assert.equal(verdict([pass, pass], 2), 'pass');
  assert.equal(verdict([pass], 2), 'inconclusive');
  assert.equal(verdict([pass, unsure], 2), 'inconclusive');
  assert.equal(verdict([pass, fail], 7), 'fail');
  assert.deepEqual((['pass', 'fail', 'inconclusive'] as const).map(exitCode), [0, 1, 75]);
});

test('the slower browser decides, and no measurement is not slowness', () => {
  assert.equal(
    slowest([
      [60, 58, 61],
      [8, 9, 30],
    ]),
    9,
  );
  assert.equal(slowest([[], []]), undefined);
});

test('an attack counts once it landed and the attacker received it too, and never twice', () => {
  const hit = { id: '1:1:9:landed', from: 0, to: 1, landed: true };
  const b = view({ seat: 1, attacks: [hit] });
  assert.equal(landings(b, view({ attacks: [hit] }), new Set()).length, 1);
  assert.equal(landings(b, view({}), new Set()).length, 0);
  assert.equal(landings(b, view({ attacks: [hit] }), new Set([hit.id])).length, 0);
  assert.equal(
    landings(view({ seat: 1, attacks: [{ ...hit, landed: false }] }), view({ attacks: [hit] }), new Set()).length,
    0,
  );
});

test('fighters compare by body, not by picture: a spear makes a picture taller, not the fighter', () => {
  const [knight, lancer] = [bodyHeight({ width: 84, height: 89 }), bodyHeight({ width: 70, height: 150 })];
  assert.equal(knight, 66);
  assert.equal(lancer, 74);
  assert.equal(bodyHeight({ width: 42, height: 44.5 }), 33);
  assert.equal(bodyHeight({ width: 100, height: 100 }), undefined);
});

test('two games agree only on the same tick, after the given one', () => {
  const own = view({ sums: { '2:60': ['a'], '2:120': ['b'], '2:180': ['c'] } });
  const other = view({ sums: { '2:60': ['a'], '2:120': ['x'], '2:180': ['c'] } });
  assert.deepEqual(agreement(own, other, 60), { compared: 2, same: 1 });
  assert.deepEqual(agreement(own, other, 180), { compared: 0, same: 0 });
});

/** Ask the link for a tunnel; resolves with the socket once it is open, or undefined when the link refuses. */
const tunnel = (link: { url: string }, target: string) =>
  new Promise<Socket | undefined>((resolve) => {
    const socket = connect(Number(new URL(link.url).port), '127.0.0.1', () =>
      socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`),
    );
    socket.once('data', (data) => resolve(data.toString().includes(' 200 ') ? socket : undefined));
    socket.on('error', () => resolve(undefined));
    socket.on('close', () => resolve(undefined));
  });

test('cutting the link ends open connections and refuses new ones until it is restored', async () => {
  const server = createServer((socket) => socket.on('error', () => undefined).pipe(socket));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const link = await openLink(false);
  try {
    const open = await tunnel(link, `127.0.0.1:${port}`);
    assert.ok(open);
    const closed = new Promise((resolve) => open.once('close', resolve));
    link.cut();
    await closed;
    assert.equal(await tunnel(link, `127.0.0.1:${port}`), undefined);
    link.restore();
    const again = await tunnel(link, `127.0.0.1:${port}`);
    assert.ok(again);
    assert.equal(await tunnel(link, 'game.netlify.app:443'), undefined, 'the public app stays out of reach');
  } finally {
    link.close();
    server.close();
  }
});
