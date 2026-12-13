import { profileById } from '@gm/host/input-profile';
import { PROFILES, type GameManifest, type Profile } from '@ogm/contracts';

import { PROFILE_VIEWPORTS } from '../browser.js';
import { fakePadSpec, profileContext, resolvePadStep } from '../handheld/pad.js';
import type { SoloJourney, Step } from '../qa/journey.js';

export type HarnessProfile = keyof typeof PROFILE_VIEWPORTS;

const devices = {
  mini: { input: 'miyoo-mini-flip', cpuRate: 8, touch: false },
  'handheld-linux': { input: 'rg35xx-plus', cpuRate: 4, touch: false },
  'handheld-android': { input: 'generic-standard', cpuRate: 2, touch: true },
  deck: { input: 'steam-deck', cpuRate: 1, touch: true },
} as const;

const padJourneySteps = new Set<Step['do']>(['goto', 'pad', 'wait', 'expect', 'read', 'shot']);

export function profileLaunchConfig(profile: Profile, manifest: GameManifest) {
  if (profile === 'web') throw new Error('use gm qa drive to verify the web profile');
  const portable = manifest.portable;
  const standard = PROFILES[profile];
  if (!portable?.targets.includes(profile)) throw new Error(`${manifest.id} does not declare the ${profile} target`);
  if (portable.kind === 'rom') throw new Error(`${manifest.id} is a ROM. Verify it in a native emulator.`);
  const render = portable.render[profile] ?? portable.render.default;
  const requires = new Set([...(portable.entries?.[profile]?.requires ?? portable.requires), render.api]);
  for (const requirement of requires) {
    if (!standard.capabilities.includes(requirement) && !standard.optionalCapabilities?.includes(requirement)) {
      throw new Error(`${manifest.id} requires ${requirement}, unavailable on ${profile}`);
    }
  }

  const device = devices[profile];
  const input = profileById(device.input);
  if (!input) throw new Error(`missing host input profile ${device.input}`);
  const limit = portable.budgets?.[profile];
  return {
    profile,
    tier: standard.assetTiers.at(-1)!,
    screens: PROFILE_VIEWPORTS[profile],
    cpuRate: device.cpuRate,
    context: { ...profileContext(input), hasTouch: device.touch },
    networks: profile === 'deck' ? (['offline', 'online'] as const) : (['offline'] as const),
    flags: profile === 'mini' ? ['--disable-webgl', '--disable-3d-apis'] : [],
    pad: fakePadSpec(input),
    inputProfile: input.id,
    faceLabels: input.faceLabels,
    declaredLimits: { bundle: limit?.bundle, peak: limit?.peak, decodedAudio: limit?.decodedAudio },
    limits: {
      bundle: Math.min(standard.budgets.bundle ?? Infinity, limit?.bundle ?? Infinity),
      peak: Math.min(standard.budgets.peak ?? Infinity, limit?.peak ?? Infinity),
      decodedAudio: Math.min(standard.budgets.decodedAudio ?? Infinity, limit?.decodedAudio ?? Infinity),
    },
  };
}

export type ProfileLaunchConfig = ReturnType<typeof profileLaunchConfig>;

export function validateProfileJourney(journey: SoloJourney, config: ProfileLaunchConfig) {
  if (journey.profile && journey.profile !== config.inputProfile) {
    throw new Error(`journey profile ${journey.profile} does not match the ${config.profile} device`);
  }
  let needsButton = true;
  let hasPad = false;
  let hasOutcome = false;
  for (const step of journey.steps) {
    if (!padJourneySteps.has(step.do)) throw new Error(`${config.profile} journeys use pad input, found ${step.do}`);
    if (step.do === 'goto') needsButton = true;
    if (step.do === 'pad') {
      const { buttons } = resolvePadStep(step, config.pad);
      if (needsButton && !buttons.length) throw new Error('the first pad step after navigation must press a button');
      needsButton = false;
      hasPad = true;
    }
    if (!needsButton && step.do === 'expect' && (step.text || step.pixels)) hasOutcome = true;
  }
  if (!hasPad) throw new Error('a profile journey must include a pad step');
  if (!hasOutcome) throw new Error('a profile journey must assert an outcome after pad input');
}
