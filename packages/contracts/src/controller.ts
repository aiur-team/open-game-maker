import { z } from 'zod';

import { controlSetSchema, touchIconSchema } from './input.js';

/**
 * A control on screen: `stick:<action>` for a stick or D-pad, `button:<action>` for a button. The host overlay marks its
 * controls with the same action (`data-stick`, `data-action`). Any action name (1 to 32 characters) is allowed.
 */
export const controlKeySchema = z.string().regex(/^(stick|button):.{1,32}$/su);
export type ControlKey = `stick:${string}` | `button:${string}`;

const fraction = z.number().min(0).max(1);

/** An area of the screen as fractions: its top-left corner, width and height. */
export const screenAreaSchema = z.strictObject({ x: fraction, y: fraction, width: fraction, height: fraction });
export type ScreenArea = z.infer<typeof screenAreaSchema>;

/**
 * Where one control sits: its centre as fractions of the screen, and its size against the host's default. `icon`
 * replaces the drawing on a button or a stick's nub (`none` draws it blank); `zone` is where a floating stick appears.
 */
export const controlPlaceSchema = z.strictObject({
  x: fraction,
  y: fraction,
  size: z.number().min(0.5).max(2).optional(),
  icon: z.union([touchIconSchema, z.literal('none')]).optional(),
  zone: screenAreaSchema.optional(),
});
export type ControlPlace = z.infer<typeof controlPlaceSchema>;

const placementSchema = z.record(controlKeySchema, controlPlaceSchema);

/** The most controls of each kind the host draws from one layout. */
export const DESIGN_LIMITS = { stick: 2, button: 5 } as const;

/** One control as the creator placed it in the controller editor; it plays once it has an action. */
export const designControlSchema = z.strictObject({
  id: z.string().min(1).max(16),
  type: z.enum(['button', 'stick']),
  /** A stick drawn as the D-pad: fixed, blank, and the only stick of its layout. */
  dpad: z.boolean().optional(),
  /** Empty by default, sticks included. */
  icon: touchIconSchema.optional(),
  /** Percent of the host's own size for its kind. */
  size: z.number().min(50).max(200),
  action: z.string().min(1).max(32).optional(),
  x: fraction,
  y: fraction,
  float: z.boolean().optional(),
  zone: screenAreaSchema.optional(),
  /** The set of four it was added with, moved together by the set's handle. */
  group: z.string().min(1).max(16).optional(),
});
export type DesignControl = z.infer<typeof designControlSchema>;

export const designGroupSchema = z.strictObject({
  id: z.string().min(1).max(16),
  kind: z.enum(['diamond', 'gamecube']),
  x: fraction,
  y: fraction,
});
export type DesignGroup = z.infer<typeof designGroupSchema>;

/**
 * The controller editor's own record of a layout, so it opens exactly as it was left: what it was copied from (a
 * game id, or `custom`), every placed control including those without an action yet, and the sets of four.
 */
export const controllerDesignSchema = z
  .strictObject({
    source: z.string().min(1).max(64),
    controls: z.array(designControlSchema).max(DESIGN_LIMITS.stick + DESIGN_LIMITS.button),
    groups: z.array(designGroupSchema).max(DESIGN_LIMITS.button),
    next: z.number().int().min(1),
  })
  .refine(
    (design) =>
      (['stick', 'button'] as const).every(
        (type) => design.controls.filter((control) => control.type === type).length <= DESIGN_LIMITS[type],
      ),
    { message: 'More controls of one kind than the host draws' },
  );
export type ControllerDesign = z.infer<typeof controllerDesignSchema>;

/**
 * A controller layout (core #3402), made with the controller editor. The host owns setup and drawing; a game or a
 * player only stores this. `set` replaces the gameplay control set (a preset, remaps, float or static); each
 * orientation places controls anywhere on screen. A control without a place keeps the host's own.
 */
export const controllerLayoutSchema = z.strictObject({
  version: z.literal(1),
  set: controlSetSchema.optional(),
  portrait: placementSchema.optional(),
  landscape: placementSchema.optional(),
  /** The editor's design this layout was made from; the host reads only `set` and the places. */
  design: controllerDesignSchema.optional(),
});
export type ControllerLayout = z.infer<typeof controllerLayoutSchema>;

/** The stored layout when it is valid for this version, else nothing, so the game's own controls show. */
export function readControllerLayout(value: unknown): ControllerLayout | undefined {
  return controllerLayoutSchema.safeParse(value).data;
}
