import { HOST_BUTTONS } from '@ogm/contracts/input';
import { inputProfileSchema, type InputProfile } from '@ogm/contracts/input-profile';
import { describe, expect, it, vi } from 'vitest';

import { GamepadPoller } from './gamepad.js';
import {
  INPUT_PROFILES,
  applyEvdevEvent,
  emitSdlMapping,
  matchProfile,
  profileById,
  profileFor,
  profileGetGamepads,
  resolveConfirm,
  standardPadFromEvdev,
  standardPadFromSdl,
  standardPadFromW3c,
  type EvdevState,
  type StandardPad,
} from './input-profile.js';

const miyoo = profileById('miyoo-mini-flip')!;
const deck = profileById('steam-deck')!;
const rg35xx = profileById('rg35xx-plus')!;
const trimui = profileById('trimui-smart-pro')!;
const generic = profileById('generic-standard')!;

function pressed(pad: StandardPad) {
  return HOST_BUTTONS.filter((_, index) => pad.buttons[index]?.pressed);
}

describe('handheld input profiles', () => {
  it('validates every shipped profile against the handheld export contract', () => {
    const profiles = INPUT_PROFILES.map((profile) => inputProfileSchema.parse(profile));
    expect(profiles.map(({ id }) => id)).toEqual([
      'miyoo-mini-flip',
      'steam-deck',
      'rg35xx-plus',
      'trimui-smart-pro',
      'generic-standard',
    ]);
    expect(generic.controls.buttons).toEqual(HOST_BUTTONS);
    expect(miyoo.screen).toEqual({ w: 752, h: 560 });
    expect(miyoo.controls).toMatchObject({ physical: true, touch: false, sticks: 0, analogTriggers: false });
    expect(miyoo.system).toEqual({ pause: 'start', home: 'menu', back: 'select' });
  });

  it.each([
    'Steam Virtual Gamepad (STANDARD GAMEPAD Vendor: 28de Product: 11ff)',
    'Valve Controller (Vendor: 28de Product: 1205)',
    'Steam Deck',
    '28DE:11FF',
    '28de-1205-Controller',
  ])('matches the Steam Deck profile for %s', (id) => {
    expect(matchProfile(id)).toBe(deck);
    expect(profileFor(id)).toBe(deck);
  });

  it('resolves the ordinary and QA-specific fallback IDs', () => {
    for (const profile of INPUT_PROFILES) {
      expect(matchProfile(`OGM profile ${profile.id}`)).toBe(profile);
      expect(profileGetGamepads(profile, () => undefined)()).toEqual([null]);
    }
    expect(profileById('unknown')).toBeUndefined();
    expect(matchProfile('OGM profile miyoo-mini-flip-fake')).toBeUndefined();
    expect(matchProfile('Third-party adapter OGM profile trimui-smart-pro')).toBeUndefined();
    expect(matchProfile('Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)')).toBeUndefined();
    expect(profileFor('unknown')).toBe(generic);
    expect(resolveConfirm(miyoo, 'auto')).toBe('east');
    expect(resolveConfirm(miyoo, 'south')).toBe('south');
    expect(resolveConfirm(deck)).toBe('south');
    expect(resolveConfirm()).toBe('south');
  });

  it.each([
    [57, 'east'],
    [29, 'south'],
    [42, 'north'],
    [56, 'west'],
    [18, 'l1'],
    [20, 'r1'],
    [15, 'l2'],
    [14, 'r2'],
    [97, 'select'],
    [28, 'start'],
    [1, 'menu'],
    [103, 'up'],
    [108, 'down'],
    [105, 'left'],
    [106, 'right'],
  ])('translates Miyoo evdev code %i to %s', (code, position) => {
    const native: EvdevState = { held: new Set() };
    applyEvdevEvent(native, { type: 1, code, value: 1 });
    const pad = standardPadFromEvdev(miyoo, native);
    expect(pressed(pad)).toEqual([position]);
    expect(pad).toMatchObject({
      id: 'OGM profile miyoo-mini-flip',
      mapping: 'standard',
      connected: true,
      timestamp: 1,
      axes: [0, 0, 0, 0],
    });
    expect(pad.buttons).toHaveLength(17);
    applyEvdevEvent(native, { type: 1, code, value: 2 });
    applyEvdevEvent(native, { type: 3, code, value: 0 });
    expect(standardPadFromEvdev(miyoo, native).timestamp).toBe(1);
    expect(pressed(standardPadFromEvdev(miyoo, native))).toEqual([position]);
    applyEvdevEvent(native, { type: 1, code, value: 0 });
    expect(pressed(standardPadFromEvdev(miyoo, native))).toEqual([]);
    expect(standardPadFromEvdev(miyoo, native).timestamp).toBe(2);
  });

  it('feeds native state to the existing poller and releases the device on disconnect', () => {
    const connected: EvdevState = { held: new Set() };
    let native: unknown = connected;
    const getGamepads = profileGetGamepads(miyoo, () => native);
    const frame = vi.fn();
    const poller = new GamepadPoller({ getGamepads, raf: () => 1, cancelRaf: () => undefined, now: () => 10 });
    poller.setMapping({ jump: 'east' }, { jump: 'button' });
    poller.onFrame(frame);
    applyEvdevEvent(connected, { type: 1, code: 57, value: 1 });
    poller.poll();
    native = undefined;
    poller.poll();
    expect(getGamepads()).toEqual([null]);
    expect(frame.mock.calls.map(([sample]) => sample)).toMatchObject([
      { tick: 10, source: 'gamepad', playerIndex: 0, actions: { jump: true } },
      { tick: 10, source: 'gamepad', playerIndex: 0, actions: { jump: false } },
    ]);
  });

  it('rejects a partial W3C pad before it reaches the poller', () => {
    const pad = standardPadFromSdl(rg35xx, { buttons: [true] });
    expect(profileGetGamepads(deck, () => pad)()).toEqual([pad]);
    expect(profileGetGamepads(deck, () => ({ mapping: '' }))()).toEqual([null]);
    expect(profileGetGamepads(deck, () => ({ ...pad, axes: undefined }))()).toEqual([null]);
    expect(profileGetGamepads(deck, () => ({ ...pad, buttons: undefined }))()).toEqual([null]);
  });

  it('maps the RG35XX Plus west and north buttons in their corrected physical positions', () => {
    expect(pressed(standardPadFromSdl(rg35xx, { buttons: [true] }))).toEqual(['east']);
    expect(pressed(standardPadFromSdl(rg35xx, { buttons: [false, false, true] }))).toEqual(['west']);
    expect(pressed(standardPadFromSdl(rg35xx, { buttons: [false, false, false, true] }))).toEqual(['north']);
    expect(emitSdlMapping(rg35xx)).toContain('platform:Linux,a:b1,b:b0,x:b2,y:b3');
    expect(emitSdlMapping(deck)).toBeUndefined();
  });

  it('maps TrimUI SDL sticks, analog triggers and both bits of a diagonal hat', () => {
    const native = { buttons: [], axes: [-32768, 32767, -32768, 16000, -8000, 32767], hat: 1 | 8 };
    const pad = standardPadFromSdl(trimui, native, 2);
    expect(pad.index).toBe(2);
    expect(pad.axes).toEqual([-1, 1, 16000 / 32767, -8000 / 32768]);
    expect(pressed(pad)).toEqual(['r2', 'up', 'left']);
    expect(pad.buttons[6]).toEqual({ value: 0, touched: false, pressed: false });
    expect(pad.buttons[7]).toEqual({ value: 1, touched: true, pressed: true });
    expect(emitSdlMapping(trimui)).toContain('lefttrigger:a2,righttrigger:a5');
    expect(emitSdlMapping(trimui)).toContain('dpup:h0.1,dpdown:h0.4,dpleft:h0.8,dpright:h0.2');
    expect(standardPadFromSdl(trimui, { buttons: [] }).buttons[6]?.value).toBe(0);
  });

  it('passes standard W3C pads through and remaps only an explicitly declared raw pad', () => {
    const standard = standardPadFromSdl(rg35xx, { buttons: [true] });
    expect(standardPadFromW3c(deck, standard)).toBe(standard);
    const raw = { ...standard, mapping: '', axes: [0, -0.5, 1.5], connected: false };
    expect(standardPadFromW3c(deck, raw)).toBe(raw);
    const profile: InputProfile = {
      ...deck,
      source: { kind: 'w3c', buttons: { '1': 'west' }, axes: { '2': 'leftX' } },
    };
    expect(standardPadFromW3c(profile, standard)).toBe(standard);
    const pad = standardPadFromW3c(profile, raw);
    expect(pressed(pad)).toEqual(['west']);
    expect(pad).toMatchObject({
      id: raw.id,
      index: raw.index,
      connected: false,
      axes: [1, 0, 0, 0],
      mapping: 'standard',
    });
  });
});
