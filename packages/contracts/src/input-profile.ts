import { z } from 'zod';

import { HOST_BUTTONS, hostButtonSchema, type HostButton } from './input.js';

/** Device families an export is built for. A profile can match one directly. */
export const EXPORT_TARGETS = ['miyoo-mini', 'steam-deck', 'android-handheld', 'linux-handheld'] as const;
export type ExportTarget = (typeof EXPORT_TARGETS)[number];
export const exportTargetSchema = z.enum(EXPORT_TARGETS);

const nativeIndex = z.string().regex(/^(?:0|[1-9]\d{0,3})$/u);
const axisNameSchema = z.enum(['leftX', 'leftY', 'rightX', 'rightY', 'l2', 'r2']);
const faceLabel = z.string().min(1).max(4);
const systemShortcutButton = hostButtonSchema.exclude(['start']);

export const inputSourceSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('evdev'),
    device: z.string().regex(/^\/dev\/input\/event\d{1,2}$/u),
    keys: z.record(nativeIndex, hostButtonSchema),
  }),
  z.strictObject({
    kind: z.literal('sdl-joystick'),
    buttons: z.record(nativeIndex, hostButtonSchema),
    hat: z.boolean().optional(),
    axes: z.record(nativeIndex, axisNameSchema).optional(),
  }),
  z.strictObject({
    kind: z.literal('w3c'),
    /** Omit the button table when the browser reports `mapping: 'standard'`. */
    buttons: z.record(nativeIndex, hostButtonSchema).optional(),
    axes: z.record(nativeIndex, axisNameSchema).optional(),
  }),
]);
export type InputSource = z.infer<typeof inputSourceSchema>;

export const inputProfileSchema = z
  .strictObject({
    v: z.literal(1),
    id: z.string().regex(/^[a-z0-9-]{1,48}$/u),
    name: z.string().min(1).max(80),
    /** The runtime can recognise the device by any listed field. */
    match: z.strictObject({
      gamepadId: z.array(z.string().min(1).max(120)).min(1).max(8).optional(),
      sdlGuid: z
        .array(z.string().regex(/^[0-9a-f]{32}$/u))
        .min(1)
        .max(8)
        .optional(),
      evdevName: z.array(z.string().min(1).max(120)).min(1).max(8).optional(),
      exportTarget: exportTargetSchema.optional(),
    }),
    source: inputSourceSchema,
    controls: z.strictObject({
      physical: z.boolean(),
      touch: z.boolean(),
      sticks: z.number().int().min(0).max(2),
      analogTriggers: z.boolean(),
      buttons: z.array(hostButtonSchema).min(1).max(HOST_BUTTONS.length),
    }),
    /** Printed labels by position for prompts and settings. */
    faceLabels: z.strictObject({ south: faceLabel, east: faceLabel, west: faceLabel, north: faceLabel }),
    /** Face position that confirms in menus. Back is the other of south and east. */
    confirm: z.enum(['south', 'east']),
    /** Start always pauses under standard S4. Home opens the host system menu. */
    system: z.strictObject({
      pause: z.literal('start'),
      home: systemShortcutButton.optional(),
      back: systemShortcutButton.optional(),
    }),
    screen: z.strictObject({ w: z.number().int().min(1).max(8192), h: z.number().int().min(1).max(8192) }).optional(),
  })
  .superRefine((profile, ctx) => {
    if (Object.values(profile.match).every((field) => field === undefined)) {
      ctx.addIssue({ code: 'custom', path: ['match'], message: 'match needs at least one field' });
    }

    const buttons = new Set<HostButton>();
    profile.controls.buttons.forEach((button, index) => {
      if (buttons.has(button)) {
        ctx.addIssue({ code: 'custom', path: ['controls', 'buttons', index], message: `duplicate button ${button}` });
      }
      buttons.add(button);
    });

    const [field, table] =
      profile.source.kind === 'evdev'
        ? (['keys', profile.source.keys] as const)
        : (['buttons', profile.source.buttons] as const);
    const nativeCodes = new Map<HostButton, string>();
    for (const [code, button] of Object.entries(table ?? {})) {
      const path = ['source', field, code];
      const firstCode = nativeCodes.get(button);
      if (firstCode === undefined) {
        nativeCodes.set(button, code);
      } else {
        ctx.addIssue({ code: 'custom', path, message: `duplicate position ${button} (also code ${firstCode})` });
      }
      if (!buttons.has(button)) {
        ctx.addIssue({ code: 'custom', path, message: `${button} is not in controls.buttons` });
      }
    }

    const mappedButtons = new Set(nativeCodes.keys());
    if (profile.source.kind === 'sdl-joystick') {
      if (profile.source.hat) {
        for (const direction of ['up', 'down', 'left', 'right'] as const) mappedButtons.add(direction);
      }
      for (const axis of Object.values(profile.source.axes ?? {})) {
        if (axis === 'l2' || axis === 'r2') mappedButtons.add(axis);
      }
    }

    const back = profile.confirm === 'east' ? 'south' : 'east';
    const required: [string[], HostButton | undefined][] = [
      [['confirm'], profile.confirm],
      [['confirm'], back],
      [['system', 'pause'], profile.system.pause],
      [['system', 'home'], profile.system.home],
      [['system', 'back'], profile.system.back],
    ];
    for (const [path, button] of required) {
      if (button === undefined) continue;
      if (!buttons.has(button)) {
        ctx.addIssue({ code: 'custom', path, message: `${button} is not in controls.buttons` });
      } else if (table && !mappedButtons.has(button)) {
        ctx.addIssue({ code: 'custom', path, message: `${button} is not mapped in source.${field}` });
      }
    }
  });
export type InputProfile = z.infer<typeof inputProfileSchema>;

export const inputprofileSchemas = {
  'input-profile.profile.v1': inputProfileSchema,
} satisfies Record<string, z.ZodType>;
export const inputProfileSchemas = inputprofileSchemas;
