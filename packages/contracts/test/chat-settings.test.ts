import { expect, it } from 'vitest';

import { chatSettingsOf, chatValue, nextChatValue, withChatValue } from '../src/chat-settings.js';
import type { ControlDecl } from '../src/game-editor.js';

const kinds = [
  { id: 'scout', label: 'Scout', group: 'enemy' },
  { id: 'chief', label: 'Chief', group: 'enemy' },
  { id: 'hero', label: 'Hero', group: 'player' },
];
const looks = { id: 'look.things', label: 'Colours', scope: 'global', widget: { kind: 'looks', kinds }, default: {} };
const music = { id: 'scene.music', label: 'Music', scope: 'global', widget: { kind: 'asset', assetKind: 'music' } };
const settings = chatSettingsOf([looks, music] as ControlDecl[]);
const named = (label: string) => settings.find((setting) => setting.label === label)!;
const colours = (label: string, value: object) => chatValue(named(label), { 'look.things': value });

// A single hero under two names would be two readings of "make the hero red".
it('names all of a group, each kind, and a group of one only once', () => {
  expect(settings.map(({ label }) => label)).toEqual(['All enemies', 'Scout', 'Chief', 'Hero']);
});

it('reads the colour a figure is drawn in', () => {
  const blue = { 'group:enemy': { tint: '#0000ff' } };
  expect(colours('All enemies', {})).toBe('own');
  expect(colours('Chief', blue)).toBe('#0000ff');
  expect(colours('All enemies', blue)).toBe('#0000ff');
  expect(colours('All enemies', { ...blue, 'kind:chief': { tint: '#ff0000' } })).toMatch(/^mixed~/u);
  expect(colours('Hero', blue)).toBe('own');
});

it('takes a colour or the own one, and nothing else', () => {
  const next = (to: string) => nextChatValue(named('Chief'), 'own', { control: 'x', to });
  expect(next('#2F6BFF')).toBe('#2f6bff');
  expect(next('own')).toBe('own');
  for (const wrong of ['mixed~abc', 'blue', 'url(x)']) expect(next(wrong)).toBeUndefined();
});

// To take only the chief's entry away would leave him as blue as the others.
it('gives one kind its own colour while the others keep the one of all', () => {
  const blue = { tint: '#0000ff' };
  for (const looksNow of [{ 'group:enemy': blue }, { 'group:enemy': blue, 'kind:chief': { tint: '#ff0000' } }]) {
    const next = withChatValue(named('Chief'), { 'look.things': looksNow }, 'own');
    expect(next).toEqual({ 'kind:scout': blue });
    expect(colours('Chief', next as object)).toBe('own');
  }
});

it('tells one mixture from another', () => {
  const red = (id: string) => colours('All enemies', { [`kind:${id}`]: { tint: '#ff0000' } });
  expect(red('chief')).toBe(red('chief'));
  expect(red('chief')).not.toBe(red('scout'));
});
