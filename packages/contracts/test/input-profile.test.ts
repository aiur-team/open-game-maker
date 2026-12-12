import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { toJSONSchema } from 'zod';

import { inputProfileSchema, inputProfileSchemas, type InputProfile } from '../src/input-profile.js';
import { HOST_BUTTONS as PORTABLE_HOST_BUTTONS } from '../src/portable.js';
import { loadJson } from './helpers.js';

const fixtureDirectory = new URL('../fixtures/input-profile/profile/', import.meta.url);
const fixtures = readdirSync(fixtureDirectory).filter((file) => file.endsWith('.json'));

describe('input profiles', () => {
  it.each(fixtures)('round-trips %s', (file) => {
    const fixture = loadJson(`fixtures/input-profile/profile/${file}`);
    const parsed = inputProfileSchema.parse(fixture);
    expect(inputProfileSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(fixture);
  });

  it.each([
    ['duplicate-position', 'source.keys.57'],
    ['legacy-name', 'source.keys.57'],
    ['missing-confirm-side', 'confirm'],
    ['pause-not-start', 'system.pause'],
    ['empty-match', 'match'],
  ])('rejects %s at %s', (name, path) => {
    const result = inputProfileSchema.safeParse(loadJson(`fixtures/input-profile-negative/${name}.json`));
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path.join('.')).toBe(path);
  });

  it('accepts every portable host button position', () => {
    const profile = inputProfileSchema.parse(loadJson('fixtures/input-profile/profile/steam-deck.json'));
    const controls = { ...profile.controls, buttons: PORTABLE_HOST_BUTTONS };
    expect(inputProfileSchema.safeParse({ ...profile, controls }).success).toBe(true);
  });

  it('keeps Start reserved for pause when a profile has a Back shortcut', () => {
    const profile = inputProfileSchema.parse(loadJson('fixtures/input-profile/profile/miyoo-mini-flip.json'));
    const result = inputProfileSchema.safeParse({ ...profile, system: { ...profile.system, back: 'start' } });
    expect(result.error?.issues[0]?.path).toEqual(['system', 'back']);
  });

  it('rejects a Back shortcut that shares the system menu button', () => {
    const profile = inputProfileSchema.parse(loadJson('fixtures/input-profile/profile/miyoo-mini-flip.json'));
    const result = inputProfileSchema.safeParse({ ...profile, system: { ...profile.system, back: 'menu' } });
    expect(result.error?.issues[0]?.path).toEqual(['system', 'back']);
  });

  it('rejects an advertised stick on a key-only evdev source', () => {
    const profile = inputProfileSchema.parse(loadJson('fixtures/input-profile/profile/miyoo-mini-flip.json'));
    const result = inputProfileSchema.safeParse({ ...profile, controls: { ...profile.controls, sticks: 1 } });
    expect(result.error?.issues[0]?.path).toEqual(['controls', 'sticks']);
  });

  it.each([
    ['28', ['system', 'pause']],
    ['57', ['confirm']],
  ] as const)('requires evdev key %s even when its position is in controls.buttons', (key, path) => {
    const profile = loadJson<InputProfile>('fixtures/input-profile/profile/miyoo-mini-flip.json');
    if (profile.source.kind !== 'evdev') throw new Error('expected an evdev profile');
    delete profile.source.keys[key];

    const result = inputProfileSchema.safeParse(profile);
    expect(result.error?.issues[0]?.path).toEqual(path);
  });

  it('validates system shortcuts mapped through an SDL hat and trigger axis', () => {
    const profile = loadJson<InputProfile>('fixtures/input-profile/profile/miyoo-mini-flip.json');
    const sdlProfile = {
      ...profile,
      controls: { ...profile.controls, buttons: ['south', 'east', 'start', 'up', 'down', 'left', 'right', 'l2'] },
      source: {
        kind: 'sdl-joystick',
        buttons: { '0': 'south', '1': 'east', '2': 'start' },
        hat: true,
        axes: { '0': 'l2' },
      },
      system: { pause: 'start', home: 'up', back: 'l2' },
    } satisfies InputProfile;
    expect(inputProfileSchema.parse(sdlProfile)).toEqual(sdlProfile);

    const result = inputProfileSchema.safeParse({ ...sdlProfile, source: { ...sdlProfile.source, hat: false } });
    expect(result.error?.issues[0]?.path).toEqual(['system', 'home']);
  });

  it('rejects an SDL trigger axis that would override a mapped button', () => {
    const profile = loadJson<InputProfile>('fixtures/input-profile/profile/miyoo-mini-flip.json');
    const sdlProfile = {
      ...profile,
      controls: { ...profile.controls, buttons: ['south', 'east', 'start', 'l2'] },
      source: {
        kind: 'sdl-joystick',
        buttons: { '0': 'south', '1': 'east', '2': 'start', '3': 'l2' },
        axes: { '0': 'l2' },
      },
      system: { pause: 'start' },
    } satisfies InputProfile;

    const result = inputProfileSchema.safeParse(sdlProfile);
    expect(result.error?.issues[0]?.path).toEqual(['source', 'axes', '0']);
  });

  it('rejects an advertised gameplay button that has no native input', () => {
    const profile = loadJson<InputProfile>('fixtures/input-profile/profile/miyoo-mini-flip.json');
    if (profile.source.kind !== 'evdev') throw new Error('expected an evdev profile');
    delete profile.source.keys['56'];

    const result = inputProfileSchema.safeParse(profile);
    const westIndex = profile.controls.buttons.indexOf('west');
    expect(result.error?.issues[0]?.path).toEqual(['controls', 'buttons', westIndex]);
  });

  it('accepts an explicit browser mapping that reads triggers from axes', () => {
    const profile = loadJson<InputProfile>('fixtures/input-profile/profile/steam-deck.json');
    const browserProfile = {
      ...profile,
      controls: { ...profile.controls, sticks: 0, buttons: ['south', 'east', 'start', 'l2'] },
      source: {
        kind: 'w3c',
        buttons: { '0': 'south', '1': 'east', '2': 'start' },
        axes: { '0': 'l2' },
      },
      system: { pause: 'start', back: 'l2' },
    } satisfies InputProfile;

    expect(inputProfileSchema.parse(browserProfile)).toEqual(browserProfile);
  });

  it.each(['sdl-joystick', 'w3c'] as const)(
    'requires both axes for each advertised stick on a custom %s source',
    (kind) => {
      const profile = inputProfileSchema.parse(loadJson('fixtures/input-profile/profile/steam-deck.json'));
      const mappedProfile = {
        ...profile,
        controls: { ...profile.controls, buttons: ['south', 'east', 'start'] },
        source: {
          kind,
          buttons: { '0': 'south', '1': 'east', '2': 'start' },
          axes: { '0': 'leftX', '1': 'leftY', '2': 'rightX' },
        },
        system: { pause: 'start' },
      } satisfies InputProfile;

      expect(inputProfileSchema.safeParse(mappedProfile).error?.issues[0]?.path).toEqual(['controls', 'sticks']);
      const controls = { ...mappedProfile.controls, sticks: 1 };
      expect(inputProfileSchema.safeParse({ ...mappedProfile, controls }).success).toBe(true);
    },
  );

  it.each(['sdl-joystick', 'w3c'] as const)('rejects duplicate stick axes in an explicit %s mapping', (kind) => {
    const profile = loadJson<InputProfile>('fixtures/input-profile/profile/steam-deck.json');
    const mappedProfile = {
      ...profile,
      controls: { ...profile.controls, sticks: 1, buttons: ['south', 'east', 'start'] },
      source: {
        kind,
        buttons: { '0': 'south', '1': 'east', '2': 'start' },
        axes: { '0': 'leftX', '1': 'leftY', '2': 'leftX' },
      },
      system: { pause: 'start' },
    } satisfies InputProfile;

    const result = inputProfileSchema.safeParse(mappedProfile);
    expect(result.error?.issues[0]?.path).toEqual(['source', 'axes', '2']);
  });

  it('requires explicit browser buttons when declaring native axes', () => {
    const profile = loadJson<InputProfile>('fixtures/input-profile/profile/steam-deck.json');
    const result = inputProfileSchema.safeParse({ ...profile, source: { kind: 'w3c', axes: { '0': 'leftX' } } });
    expect(result.error?.issues[0]?.path).toEqual(['source', 'axes']);
  });

  it('registers the profile schema and keeps its emitted file current', () => {
    const stem = 'input-profile.profile.v1';
    expect(Object.keys(inputProfileSchemas)).toEqual([stem]);
    expect(loadJson(`schemas/${stem}.json`)).toEqual({
      ...toJSONSchema(inputProfileSchemas[stem], { target: 'draft-2020-12' }),
      $id: `https://open-game-maker-2000.local/schemas/${stem}.json`,
    });
  });
});
