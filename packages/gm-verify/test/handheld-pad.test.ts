import { matchProfile, profileById } from '@gm/host/input-profile';
import { describe, expect, it } from 'vitest';

import { fakePadSpec, profileContext, resolvePadStep } from '../src/handheld/pad.js';
import { stepSchema } from '../src/qa/journey.js';

function padStep(input: { buttons?: (string | number)[]; axes?: number[] }) {
  const step = stepSchema.parse({ do: 'pad', ...input });
  if (step.do !== 'pad') throw new Error('Expected a pad step');
  return step;
}

describe('handheld fake pads', () => {
  const standardButtons = Array.from({ length: 17 }, (_, index) => index);
  const miyoo = profileById('miyoo-mini-flip')!;
  const deck = profileById('steam-deck')!;

  it('keeps the full default standard pad for existing journeys', () => {
    expect(fakePadSpec()).toEqual({
      id: 'QA standard gamepad',
      allowed: standardButtons,
      axes: 4,
      analogTriggers: true,
    });
  });

  it('uses the Mini Flip button set and the production browser profile selector', () => {
    const spec = fakePadSpec(miyoo);
    expect(spec).toEqual({
      id: 'OGM profile miyoo-mini-flip',
      allowed: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16],
      axes: 0,
      analogTriggers: false,
    });
    expect(matchProfile(spec.id)).toBe(miyoo);
  });

  it('uses Chromium’s exact Steam virtual pad ID and all Deck controls', () => {
    const spec = fakePadSpec(deck);
    expect(spec).toEqual({
      id: 'Steam Virtual Gamepad (STANDARD GAMEPAD Vendor: 28de Product: 11ff)',
      allowed: standardButtons,
      axes: 4,
      analogTriggers: true,
    });
    expect(matchProfile(spec.id)).toBe(deck);
  });

  it('resolves positions and numbers while rejecting a missing stick and stick-click', () => {
    const spec = fakePadSpec(miyoo);
    expect(resolvePadStep(padStep({ buttons: ['east', 'up', 16] }), spec)).toEqual({
      buttons: [1, 12, 16],
      axes: [],
    });
    expect(() => resolvePadStep(padStep({ buttons: ['l3'] }), spec)).toThrow(
      'profile miyoo-mini-flip has no l3 (button 10)',
    );
    expect(() => resolvePadStep(padStep({ axes: [1] }), spec)).toThrow(
      'profile miyoo-mini-flip has no analog stick (axis 0)',
    );
    expect(resolvePadStep(padStep({ buttons: ['menu'], axes: [0, 0] }), spec).axes).toEqual([0, 0]);
  });

  it('uses the physical screen and touch settings with a DPR of one', () => {
    expect(profileContext(miyoo)).toEqual({
      viewport: { width: 752, height: 560 },
      deviceScaleFactor: 1,
      hasTouch: false,
      isMobile: false,
    });
    expect(profileContext(deck)).toMatchObject({ viewport: { width: 1280, height: 800 }, hasTouch: true });
    expect(profileContext(profileById('generic-standard')!)).not.toHaveProperty('viewport');
  });
});
