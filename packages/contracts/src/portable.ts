import { z } from 'zod';

import type { Tier } from './assets.js';
import { hostButtonSchema, type HostButton } from './input.js';

export { HOST_BUTTONS, hostButtonSchema, type HostButton } from './input.js';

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

export const RESERVED_HOST_BUTTONS: readonly HostButton[] = ['start', 'menu'];
const hostButtonAliases = new Map<string, HostButton>([
  ['a', 'south'],
  ['b', 'east'],
  ['x', 'west'],
  ['y', 'north'],
  ['lb', 'l1'],
  ['rb', 'r1'],
  ['lt', 'l2'],
  ['rt', 'r2'],
]);

/** Legacy controller maps may use aliases. Portable manifests declare positions directly. */
export function resolveHostButton(button: string): HostButton | undefined {
  return hostButtonAliases.get(button) ?? hostButtonSchema.safeParse(button).data;
}

export const portablePadButtonSchema = hostButtonSchema.extract([
  'south',
  'east',
  'west',
  'north',
  'l1',
  'r1',
  'l2',
  'r2',
  'select',
  'up',
  'down',
  'left',
  'right',
]);

const padMinButtons = [
  'up',
  'down',
  'left',
  'right',
  'south',
  'east',
  'west',
  'north',
  'l1',
  'r1',
  'select',
  'start',
] as const;

export const PAD_INPUT_SETS = {
  'pad-min': { buttons: padMinButtons, optionalButtons: ['l2', 'r2'], sticks: [] },
  'pad-full': { buttons: [...padMinButtons, 'l2', 'r2', 'l3', 'r3'], optionalButtons: [], sticks: ['left', 'right'] },
} as const satisfies Record<
  string,
  { buttons: readonly HostButton[]; optionalButtons: readonly HostButton[]; sticks: readonly ('left' | 'right')[] }
>;

export const portableInputSetSchema = z.enum(['touch', 'keyboard', 'pad-min', 'pad-full']);
const screenSizeSchema = z.strictObject({ w: z.number().int().positive(), h: z.number().int().positive() });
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

export const textEntryKindSchema = z.enum(['initials', 'name', 'code']);
export const MAX_TEXT_ENTRY_LENGTH = 256;
// JSON Schema maxLength counts code points. Zod's string.max counts UTF-16 code units.
const textEntryStringSchema = z
  .string()
  .refine((value) => value.length <= 2 * MAX_TEXT_ENTRY_LENGTH && [...value].length <= MAX_TEXT_ENTRY_LENGTH, {
    message: `Text entry accepts at most ${MAX_TEXT_ENTRY_LENGTH} characters`,
  });
const textEntryLength = { maxLength: MAX_TEXT_ENTRY_LENGTH };
export const textEntryValueSchema = textEntryStringSchema.meta(textEntryLength);
export const textEntryOptionsSchema = z.looseObject({
  kind: textEntryKindSchema,
  maxLength: z.number().int().min(1).max(MAX_TEXT_ENTRY_LENGTH),
  charset: textEntryStringSchema.min(1).meta(textEntryLength).optional(),
  initial: textEntryValueSchema.optional(),
});
export type TextEntryOptions = Pick<
  z.infer<typeof textEntryOptionsSchema>,
  'kind' | 'maxLength' | 'charset' | 'initial'
>;
const capabilitiesSchema = z.array(capabilitySchema);
export const portableRenderSchema = z.strictObject({
  api: portableRenderApiSchema,
  logical: screenSizeSchema.optional(),
  fit: z.enum(['responsive', 'fixed', 'integer']),
});
const optionalRender = portableRenderSchema.optional();
const perProfileRender = {
  web: optionalRender,
  mini: optionalRender,
  'handheld-linux': optionalRender,
  'handheld-android': optionalRender,
  deck: optionalRender,
} satisfies Record<Profile, typeof optionalRender>;

const portableTargets = {
  standard: z.literal(1),
  targets: z.array(profileSchema).min(1),
};

const portableGameManifestSchema = z.strictObject({
  ...portableTargets,
  kind: z.literal('ogm').optional(),
  requires: capabilitiesSchema,
  entries: z
    .partialRecord(profileSchema, z.strictObject({ entry: z.string().min(1), requires: capabilitiesSchema }))
    .optional(),
  render: z.strictObject({ default: portableRenderSchema, ...perProfileRender }),
  sim: z.array(z.string().min(1)).optional(),
  pad: z.record(z.string().min(1).max(32), portablePadButtonSchema).optional(),
  budgets: z.partialRecord(profileSchema, portableBudgetsSchema).optional(),
  text: z.array(textEntryKindSchema).optional(),
  offlineModes: z.array(z.string().min(1)).optional(),
});

/** Source path to a cart under the game root. */
export const portableRomSchema = z.strictObject({
  system: z.literal('gba'),
  file: z.string().regex(/^(?!(?:[^/]+\/)*\.{1,2}\/)(?:[A-Za-z0-9._ -]+\/)*[A-Za-z0-9._ -]+\.gba$/u),
  sram: z.literal('srm'),
});

const portableRomManifestSchema = z.strictObject({
  ...portableTargets,
  kind: z.literal('rom'),
  rom: portableRomSchema,
});

/** Portable game standard §3.2 and the ROM descriptor in §6. */
export const portableManifestSchema = z.discriminatedUnion('kind', [
  portableGameManifestSchema,
  portableRomManifestSchema,
]);
export type PortableManifest = z.infer<typeof portableManifestSchema>;
