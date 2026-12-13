import { expect, it } from 'vitest';

import type { HostControlSet } from '@ogm/contracts/input';
import type { InputProfile } from '@ogm/contracts/input-profile';

import { bindControlSet } from './binding.js';
import type { ActionKinds } from './gamepad.js';
import { profileById } from './input-profile.js';

const miyoo = profileById('miyoo-mini-flip')!;
const button = (action: string): HostControlSet['buttons'][number] => ({
  action,
  icon: 'action',
  label: action,
  behavior: 'tap',
});
const menu: HostControlSet = {
  layout: 'stick',
  stick: 'move',
  buttons: [
    { ...button('ok'), icon: 'confirm' },
    { ...button('cancel'), icon: 'back' },
  ],
};
const menuActions = { move: 'stick', ok: 'button', cancel: 'button' } as const;
const twoStick: HostControlSet = { layout: 'two-stick', stick: 'move', secondStick: 'aim', buttons: [] };
const twoStickActions = {
  move: 'stick',
  aim: 'stick',
  attack: 'button',
  dodge: 'button',
  heal: 'button',
  charge: 'button',
  guard: 'button',
} satisfies ActionKinds;

it.each([
  ['miyoo-mini-flip', undefined, 'east', 'south'],
  ['steam-deck', undefined, 'south', 'east'],
  ['miyoo-mini-flip', 'south', 'south', 'east'],
] as const)('binds %s menu positions for confirm setting %s', (id, confirmSetting, confirm, back) => {
  expect(bindControlSet({ set: menu, actions: menuActions, profile: profileById(id), confirmSetting })).toEqual({
    actions: menuActions,
    mapping: { move: 'leftStick', ok: confirm, cancel: back },
    confirm: 'ok',
    back: 'cancel',
    degraded: [],
  });
});

it('keeps an explicit position and assigns the remaining actions without double-binding', () => {
  const bound = bindControlSet({ set: menu, actions: menuActions, profile: miyoo, explicit: { cancel: 'east' } });
  expect(bound.mapping).toEqual({ move: 'leftStick', cancel: 'east', ok: 'south' });
  expect(bound.confirm).toBe('ok');
  expect(bound.back).toBe('cancel');
});

it('leaves the aim stick neutral and puts the quick tap on a face button on the Miyoo', () => {
  const set = {
    ...twoStick,
    secondStickTap: 'attack',
    buttons: ['dodge', 'heal', 'charge', 'guard'].map(button),
  };
  const { mapping, degraded } = bindControlSet({ set, actions: twoStickActions, profile: miyoo });
  expect(mapping).toEqual({
    move: 'leftStick',
    aim: 'rightStick',
    dodge: 'south',
    heal: 'west',
    charge: 'east',
    guard: 'l1',
    attack: 'north',
  });
  expect(degraded).toEqual(['aim']);
});

it('moves buttons to the shoulders while face positions drive the second stick', () => {
  const set = { ...twoStick, buttons: ['dodge', 'heal', 'charge', 'guard'].map(button) };
  const { mapping, degraded } = bindControlSet({ set, actions: twoStickActions, profile: miyoo });
  expect(mapping).toEqual({
    move: 'leftStick',
    aim: 'faceDiamond',
    dodge: 'l1',
    heal: 'r1',
    charge: 'l2',
    guard: 'r2',
  });
  expect(degraded).toEqual([]);
});

it('reserves the face buttons for an explicitly mapped diamond during automatic fill', () => {
  const set = { ...twoStick, buttons: ['attack', 'dodge', 'heal'].map(button) };
  const bound = bindControlSet({
    set,
    actions: twoStickActions,
    profile: profileById('steam-deck'),
    explicit: { aim: 'faceDiamond', attack: 'east' },
  });
  expect(bound.mapping).toEqual({
    move: 'leftStick',
    aim: 'faceDiamond',
    attack: 'east',
    dodge: 'l1',
    heal: 'r1',
  });
});

it('reserves system positions and degrades when there are too many shoulder actions', () => {
  const set = { ...twoStick, buttons: ['dodge', 'heal', 'charge', 'guard', 'attack'].map(button) };
  const { mapping, degraded } = bindControlSet({ set, actions: twoStickActions, profile: miyoo });
  expect(mapping).toEqual({
    move: 'leftStick',
    aim: 'rightStick',
    dodge: 'south',
    heal: 'west',
    charge: 'east',
    guard: 'north',
    attack: 'l1',
  });
  expect(degraded).toEqual(['aim']);
});

it('leaves unavailable button positions unbound and keeps undeclared controls on their old defaults', () => {
  const compact: InputProfile = { ...miyoo, controls: { ...miyoo.controls, buttons: ['east'] } };
  expect(bindControlSet({ set: menu, actions: menuActions, profile: compact }).mapping).toEqual({
    move: 'leftStick',
    ok: 'east',
  });
  expect(bindControlSet({ set: undefined, actions: menuActions, explicit: { cancel: 'select' } }).mapping).toEqual({
    move: 'leftStick',
    ok: 'south',
    cancel: 'select',
  });
});
