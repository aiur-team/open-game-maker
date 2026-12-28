import { expect, it, vi } from 'vitest';

import { encodeBase64 } from '../../net/codec.js';
import { createLoveOnline } from './online.js';

const base64 = (text: string) => encodeBase64(new TextEncoder().encode(text));
const seat = (number: number, more = {}) => ({
  ...{ seat: number, userId: `seat-${number}`, name: `Player ${number}`, team: 0 },
  ...{ connected: true, ready: false, forfeited: false, spectator: false, ...more },
});
const start = { epoch: 'm1', mode: 'host', startAt: 0, seed: 7, primarySeat: 0, seats: [seat(0), seat(2)] };
const event = (from: number, text: string) => ({
  epoch: 'm1',
  id: 'x',
  seq: 1,
  from,
  target: 'all',
  data: base64(text),
});

function setup() {
  const files: string[] = [];
  const send = vi.fn();
  const leave = vi.fn();
  const invite = vi.fn();
  const online = createLoveOnline(send, leave, invite);
  online.ready({ FS: { writeFile: (_path: string, text: string) => files.push(text) } });
  const received = () => {
    files.length = 0;
    online.request('receive');
    return files[0];
  };
  return { online, send, leave, invite, received };
}

it('says nothing outside a room and sends nothing there', () => {
  const { online, send, received } = setup();
  expect(received()).toBeUndefined();
  online.request('send,*,hello');
  online.request('finish');
  expect(send).not.toHaveBeenCalled();
});

it('opens the page with the invitation, which a player needs before there is a room', () => {
  const { online, invite } = setup();
  online.request('invite');
  expect(invite).toHaveBeenCalledOnce();
});

// A game that still counts a player who is gone would wait for him, or leave his place empty.
it('names only the players who are there', () => {
  const { online, received } = setup();
  online.handle('net.players', { local: 2, players: [{ playerIndex: 2, name: 'Me', connected: true }] });
  expect(received()).toContain('["seats"]={{["seat"]=2,["name"]="Me"}}');
  const gone = [seat(1, { connected: false }), seat(3, { forfeited: true }), seat(4, { userId: '' })];
  online.handle('net.seats', { epoch: '', seats: [seat(0), ...gone, seat(2)] });
  expect(received()).toContain('["seats"]={{["seat"]=0,["name"]="Player 0"},{["seat"]=2,["name"]="Player 2"}}');
  expect(received()).toBeUndefined();
});

// Only the first may ask for the start, and the room names it no earlier than that.
it('says whose request starts a match, before one and in it', () => {
  const { online, received } = setup();
  online.handle('net.players', { local: 2, players: [] });
  online.handle('net.seats', { epoch: '', seats: [seat(0, { connected: false }), seat(2), seat(1)] });
  expect(received()).toContain('["first"]=1');
  online.handle('net.start', start);
  expect(received()).toContain('["first"]=0');
  online.handle('net.epoch.end', { epoch: 'm1', tick: 1 });
  online.handle('net.seats', { epoch: '', seats: [seat(2)] });
  expect(received()).toContain('["first"]=2');
});

it('ignores what cannot be a text', () => {
  const { online, received } = setup();
  online.handle('net.players', { local: 0, players: [] });
  received();
  online.handle('net.event', { ...event(1, ''), data: '%%%' });
  expect(received()).toBeUndefined();
});

it('hands over messages in order, once, as quoted data', () => {
  const { online, received } = setup();
  online.handle('net.players', { local: 0, players: [] });
  online.handle('net.event', event(2, 'first "]] os.exit() --\n'));
  online.handle('net.event', event(1, 'second'));
  const text = received()!;
  expect(text).toContain(
    'messages={{["from"]=2,["text"]="first \\"]] os.exit() --\\n"},{["from"]=1,["text"]="second"}}',
  );
  expect(received()).toBeUndefined();
});

it('addresses one seat or everybody, in the lobby and in the match', () => {
  const { online, send } = setup();
  online.handle('net.players', { local: 2, players: [] });
  online.request('send,*,a,b,c');
  expect(send).toHaveBeenLastCalledWith(
    'net.event',
    expect.objectContaining({ epoch: 'lobby', from: 2, target: 'all', data: base64('a,b,c') }),
  );
  online.handle('net.start', start);
  online.request('send,0,hi');
  expect(send).toHaveBeenLastCalledWith(
    'net.event',
    expect.objectContaining({ epoch: 'm1', target: 'seat', to: 0, data: base64('hi') }),
  );
  send.mockClear();
  online.request('send,99,no');
  online.request('send,*,' + 'x'.repeat(20_000));
  expect(send).not.toHaveBeenCalled();
});

// A game that sends only what changed must hear that something is missing, or its copy stays wrong for good.
it('counts messages as missed after a return into the match and after too long a wait', () => {
  const { online, received } = setup();
  online.handle('net.players', { local: 2, players: [] });
  online.handle('net.start', start);
  expect(received()).toContain('["missed"]=0');
  online.handle('net.start', start);
  expect(received()).toContain('["missed"]=1');
  for (let count = 0; count < 601; count++) online.handle('net.event', event(0, String(count)));
  const text = received()!;
  expect(text).toContain('["missed"]=2');
  expect(text).toContain('messages={{["from"]=0,["text"]="600"}}');
});

it('asks for the match, ends the running one and forgets a room it left', () => {
  const { online, send, leave, received } = setup();
  online.handle('net.players', { local: 0, players: [] });
  online.request('ready,1');
  online.request('start');
  online.handle('net.start', start);
  expect(received()).toContain('["match"]="m1",["seed"]=7');
  online.request('finish');
  expect(send.mock.calls).toEqual([
    ['net.ready', { ready: true }],
    ['net.start.request', {}],
    ['net.end.request', { epoch: 'm1' }],
  ]);
  online.handle('net.epoch.end', { epoch: 'm1', tick: 1 });
  expect(received()).not.toContain('match=');
  online.request('leave');
  expect(leave).toHaveBeenCalledOnce();
  online.handle('net.room.detached', {});
  expect(received()).toBe('{messages={}}');
});
