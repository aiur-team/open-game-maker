import { gzipSync } from 'node:zlib';

import { describe, expect, it } from 'vitest';

import { createSaveServer, judgeSoundResume, judgeTwoDevices, type Device } from '../src/qa/shell-checks.js';

describe('sound after an interruption', () => {
  const call = { name: 'a call', backAfterMs: 120 };

  it('passes only when every interruption ended in sound, and names the one that did not', () => {
    expect(judgeSoundResume(0.2, [call, { name: 'a trip', backAfterMs: 0 }]).verdict).toBe('pass');
    const failed = judgeSoundResume(0.2, [call, { name: 'a trip', backAfterMs: null }]);
    expect(failed.verdict).toBe('fail');
    expect(failed.reasons).toEqual(['no sound within 2 s of a tap in the game after a trip']);
  });

  it('proves nothing on a silent game', () => {
    expect(judgeSoundResume(0.001, [call]).verdict).toBe('inconclusive');
    expect(judgeSoundResume(0.2, []).verdict).toBe('inconclusive');
  });
});

describe('one account on two devices', () => {
  const none = { first: false, second: false };

  /** Asks for the lease and then sends a save, as the app does; `ask: false` sends it without asking. */
  function save(server: ReturnType<typeof createSaveServer>, device: Device, revision: number, ask = true) {
    const send = (method: string, path: string, headers: Record<string, string>, payload: string) =>
      server.answer(device, { method, path, headers, payload: Buffer.from(payload) }).status;
    if (ask && send('POST', '/lease', {}, '{}') !== 200) return 409;
    return send('PUT', '/auto', { 'if-match': String(revision) }, 'save');
  }
  const takeOver = (server: ReturnType<typeof createSaveServer>, device: Device) =>
    server.answer(device, { method: 'POST', path: '/lease', headers: {}, payload: Buffer.from('{"takeover":true}') });

  it('passes when the second device takes the lease and the first keeps its save back', () => {
    const server = createSaveServer();
    expect(save(server, 'first', 0)).toBe(200);
    expect(judgeTwoDevices(server.devices, none).verdict).toBe('inconclusive');
    takeOver(server, 'second');
    expect(save(server, 'second', 1)).toBe(200);
    expect(judgeTwoDevices(server.devices, none).verdict).toBe('inconclusive');
    expect(save(server, 'first', 2)).toBe(409);
    expect(judgeTwoDevices(server.devices, none).verdict).toBe('pass');
    expect(judgeTwoDevices(server.devices, { ...none, first: true }).reasons).toEqual([
      'the first device showed "Save failed"',
    ]);
  });

  it('fails when the second device never got the lease', () => {
    const server = createSaveServer();
    save(server, 'first', 0);
    expect(save(server, 'second', 1)).toBe(409);
    expect(judgeTwoDevices(server.devices, none)).toMatchObject({
      verdict: 'fail',
      reasons: ['the second device, which the player was using, could not save'],
    });
  });

  it('proves nothing when the second device never tried to save', () => {
    const server = createSaveServer();
    takeOver(server, 'second');
    save(server, 'first', 0);
    expect(judgeTwoDevices(server.devices, none).verdict).toBe('inconclusive');
  });

  it('fails when the first device sends a save over the lease', () => {
    const server = createSaveServer();
    takeOver(server, 'second');
    save(server, 'second', 0);
    expect(save(server, 'first', 1, false)).toBe(423);
    expect(judgeTwoDevices(server.devices, none).reasons).toEqual([
      "the first device sent 1 saves over the second one's lease",
    ]);
  });

  it('gives the second device the save of the first, and refuses one made on an older revision', () => {
    const server = createSaveServer();
    save(server, 'first', 0);
    const request = { method: 'GET', headers: {}, payload: null };
    expect(server.answer('second', { ...request, path: '' }).body).toMatchObject({
      slots: [{ slotId: 'auto', headRevision: 1 }],
    });
    expect(server.answer('second', { ...request, path: '/auto' }).body).toEqual(Buffer.from('save'));
    expect(save(server, 'first', 0)).toBe(409);
  });

  it('gives a gzipped save back unzipped, as the browser hands the app a body the real server gzipped', () => {
    const server = createSaveServer();
    server.answer('first', { method: 'POST', path: '/lease', headers: {}, payload: Buffer.from('{}') });
    const headers = { 'if-match': '0', 'content-encoding': 'gzip' };
    server.answer('first', { method: 'PUT', path: '/auto', headers, payload: gzipSync('{"data":1}') });
    const reply = server.answer('second', { method: 'GET', path: '/auto', headers: {}, payload: null });
    expect(reply.body).toEqual(Buffer.from('{"data":1}'));
    expect(reply).not.toHaveProperty(['headers', 'content-encoding']);
  });

  /* Without it the app reads an engine's file save (a LÖVE or emulator game's) as JSON, fails, and stops saving. */
  it('says a save is an imported file save, as the real server does', () => {
    const server = createSaveServer();
    server.answer('first', { method: 'POST', path: '/lease', headers: {}, payload: Buffer.from('{}') });
    const headers = { 'if-match': '0', 'content-encoding': 'gzip', 'x-save-format': 'ogm-imported-v1' };
    server.answer('first', { method: 'PUT', path: '/auto', headers, payload: gzipSync('files') });
    const reply = server.answer('second', { method: 'GET', path: '/auto', headers: {}, payload: null });
    expect(reply).toHaveProperty(['headers', 'x-save-format'], 'ogm-imported-v1');
  });
});
