import { describe, expect, it } from 'vitest';

import { profileLaunchConfig, validateProfileJourney } from '../src/profile/config.js';
import { soloJourneySchema } from '../src/qa/journey.js';
import { profileManifest } from './profile-fixture.js';

describe('portable Playwright launch config', () => {
  it('pins the two Mini screens, disabled WebGL and pad-min input', () => {
    expect(profileLaunchConfig('mini', profileManifest())).toMatchObject({
      tier: 'mini',
      inputProfile: 'miyoo-mini-flip',
      screens: [
        { width: 752, height: 560 },
        { width: 640, height: 480 },
      ],
      context: { hasTouch: false, deviceScaleFactor: 1 },
      networks: ['offline'],
      flags: ['--disable-webgl', '--disable-3d-apis'],
      cpuRate: 8,
      pad: { axes: 0 },
      faceLabels: { east: 'A', south: 'B' },
      limits: { bundle: 8_192, peak: 16_777_216 },
    });
  });

  it('selects both Deck network lanes and the other handheld screen matrices', () => {
    expect(profileLaunchConfig('deck', profileManifest())).toMatchObject({
      tier: 'desktop',
      screens: [{ width: 1280, height: 800 }],
      context: { hasTouch: true, deviceScaleFactor: 1 },
      networks: ['offline', 'online'],
      flags: [],
      cpuRate: 1,
      pad: { id: expect.stringContaining('Vendor: 28de Product: 11ff') },
    });
    expect(profileLaunchConfig('handheld-linux', profileManifest()).screens).toEqual([
      { width: 640, height: 480 },
      { width: 1280, height: 720 },
    ]);
    expect(profileLaunchConfig('handheld-android', profileManifest()).screens).toEqual([
      { width: 640, height: 480 },
      { width: 1920, height: 1080 },
    ]);
  });

  it('refuses a WebGL game on Mini and honors a profile-specific renderer and entry', () => {
    const manifest = profileManifest('webgl2');
    expect(() => profileLaunchConfig('mini', manifest)).toThrow('orbit-console requires webgl2, unavailable on mini');
    expect(profileLaunchConfig('deck', manifest).flags).toEqual([]);
    const portable = manifest.portable;
    if (!portable || portable.kind === 'rom') throw new Error('expected an OGM fixture');
    portable.entries = { mini: { entry: 'src/main.mini.ts', requires: ['canvas2d-subset'] } };
    portable.render.mini = { api: 'canvas2d-subset', fit: 'integer' };
    expect(profileLaunchConfig('mini', manifest).inputProfile).toBe('miyoo-mini-flip');
  });

  it('directs ROMs to the native emulator instead of trying to boot them in Chromium', () => {
    const manifest = profileManifest();
    manifest.portable = {
      standard: 1,
      kind: 'rom',
      targets: ['mini'],
      rom: { system: 'gba', file: 'game.gba', sram: 'srm' },
    };
    expect(() => profileLaunchConfig('mini', manifest)).toThrow(
      'orbit-console is a ROM. Verify it in a native emulator.',
    );
  });

  it('rejects keyboard actions, missing pad actions, unsupported buttons and mismatched profiles', () => {
    const config = profileLaunchConfig('mini', profileManifest());
    const journey = (steps: unknown[], profile?: string) => soloJourneySchema.parse({ name: 'proof', steps, profile });
    expect(() => validateProfileJourney(journey([{ do: 'press', key: 'Space' }]), config)).toThrow('found press');
    expect(() => validateProfileJourney(journey([{ do: 'shot', name: 'title' }]), config)).toThrow(
      'include a pad step',
    );
    expect(() => validateProfileJourney(journey([{ do: 'pad', buttons: ['east'] }]), config)).toThrow(
      'assert an outcome',
    );
    expect(() =>
      validateProfileJourney(
        journey([
          { do: 'pad', buttons: ['east'] },
          { do: 'expect', look: 'Title reads clearly' },
        ]),
        config,
      ),
    ).toThrow('assert an outcome');
    expect(() => validateProfileJourney(journey([{ do: 'pad', buttons: ['r3'] }]), config)).toThrow('has no r3');
    expect(() => validateProfileJourney(journey([{ do: 'pad', buttons: ['east'] }], 'steam-deck'), config)).toThrow(
      'does not match the mini device',
    );
  });

  it('requires a new button claim before axis-only input after reload', () => {
    const config = profileLaunchConfig('deck', profileManifest());
    const journey = soloJourneySchema.parse({
      name: 'proof',
      steps: [
        { do: 'pad', buttons: ['east'] },
        { do: 'goto', url: '{url}' },
        { do: 'pad', axes: [1] },
        { do: 'expect', text: 'Moved' },
      ],
    });
    expect(() => validateProfileJourney(journey, config)).toThrow(
      'first pad step after navigation must press a button',
    );
  });
});
