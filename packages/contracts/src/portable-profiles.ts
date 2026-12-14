import { z } from 'zod';

import type { Tier } from './assets.js';
import type { portableInputSetSchema } from './portable-input.js';

const profileIds = ['web', 'mini', 'handheld-linux', 'handheld-android', 'deck'] as const;
export const profileSchema = z.enum(profileIds, {
  error: ({ input }) => (typeof input === 'string' ? `Unknown portable profile "${input}"` : undefined),
});
export type Profile = z.infer<typeof profileSchema>;

export const portableRenderApiSchema = z.enum(['webgl2', 'canvas2d', 'canvas2d-subset']);
export const capabilitySchema = z.enum([
  ...portableRenderApiSchema.options,
  'dom',
  'wasm',
  'webaudio',
  'touch',
  'stick',
  'keyboard',
  'network',
  'rooms',
  'text-keyboard',
]);
export type PortableCapability = z.infer<typeof capabilitySchema>;

export const screenSizeSchema = z.strictObject({ w: z.number().int().positive(), h: z.number().int().positive() });
const bytesSchema = z.number().int().nonnegative();
export const portableBudgetsSchema = z.strictObject({
  bundle: bytesSchema.optional(),
  boot: bytesSchema.optional(),
  peak: bytesSchema.optional(),
  gpuTextures: bytesSchema.optional(),
  maxTexture: z.number().int().positive().optional(),
  decodedAudio: bytesSchema.optional(),
});
export type PortableBudgets = z.infer<typeof portableBudgetsSchema>;

export type PortableProfile = {
  /** Reference physical screen. Web has no fixed reference size. */
  screen: z.infer<typeof screenSizeSchema> | null;
  alternateScreens?: readonly z.infer<typeof screenSizeSchema>[];
  logical?: z.infer<typeof screenSizeSchema>;
  memoryMiB?: number | readonly [min: number, max: number];
  capabilities: readonly PortableCapability[];
  optionalCapabilities?: readonly PortableCapability[];
  inputSets: readonly z.infer<typeof portableInputSetSchema>[];
  storage: 'origin' | 'sd-card' | 'app' | 'disk';
  budgets: PortableBudgets;
  assetTiers: readonly Tier[];
  renderFpsFloor: number;
};

const MiB = 1024 ** 2;
const fullCanvas = ['webgl2', 'canvas2d', 'canvas2d-subset', 'wasm', 'webaudio'] as const;
const browser = [...fullCanvas, 'dom', 'touch', 'stick', 'network', 'rooms', 'text-keyboard'] as const;

/** Portable game standard §1. These are starting budgets pending device validation. */
export const PROFILES: Readonly<Record<Profile, PortableProfile>> = {
  web: {
    screen: null,
    capabilities: [...browser, 'keyboard'],
    inputSets: ['touch', 'keyboard', 'pad-full'],
    storage: 'origin',
    budgets: { boot: 2 * MiB, gpuTextures: 100 * MiB, maxTexture: 1024 },
    assetTiers: ['mobile', 'desktop'],
    renderFpsFloor: 30,
  },
  mini: {
    screen: { w: 750, h: 560 },
    alternateScreens: [{ w: 640, h: 480 }],
    logical: { w: 320, h: 240 },
    memoryMiB: 128,
    capabilities: ['canvas2d-subset'],
    optionalCapabilities: ['network'],
    inputSets: ['pad-min'],
    storage: 'sd-card',
    budgets: { bundle: 24 * MiB, boot: 2 * MiB, peak: 48 * MiB, maxTexture: 512, decodedAudio: 4 * MiB },
    assetTiers: ['mini'],
    renderFpsFloor: 30,
  },
  'handheld-linux': {
    screen: { w: 640, h: 480 },
    alternateScreens: [
      { w: 1024, h: 768 },
      { w: 1280, h: 720 },
    ],
    memoryMiB: 1024,
    capabilities: fullCanvas,
    optionalCapabilities: ['stick', 'network'],
    inputSets: ['pad-min'],
    storage: 'sd-card',
    budgets: {
      bundle: 150 * MiB,
      boot: 8 * MiB,
      peak: 256 * MiB,
      gpuTextures: 64 * MiB,
      maxTexture: 1024,
      decodedAudio: 16 * MiB,
    },
    assetTiers: ['low'],
    renderFpsFloor: 30,
  },
  'handheld-android': {
    screen: { w: 1920, h: 1080 },
    memoryMiB: [3 * 1024, 16 * 1024],
    capabilities: browser,
    inputSets: ['pad-full', 'touch'],
    storage: 'app',
    budgets: {
      bundle: 300 * MiB,
      boot: 16 * MiB,
      peak: 512 * MiB,
      gpuTextures: 128 * MiB,
      maxTexture: 2048,
      decodedAudio: 32 * MiB,
    },
    assetTiers: ['mobile'],
    renderFpsFloor: 30,
  },
  deck: {
    screen: { w: 1280, h: 800 },
    memoryMiB: 16 * 1024,
    capabilities: browser,
    inputSets: ['pad-full', 'touch'],
    storage: 'disk',
    budgets: {
      bundle: 1024 * MiB,
      boot: 32 * MiB,
      peak: 2048 * MiB,
      gpuTextures: 512 * MiB,
      maxTexture: 2048,
      decodedAudio: 64 * MiB,
    },
    assetTiers: ['desktop'],
    renderFpsFloor: 60,
  },
};
