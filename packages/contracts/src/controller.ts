import { z } from 'zod';

import { controlSetSchema } from './input.js';

/**
 * A control on screen: `stick:<action>` for a stick or D-pad, `button:<action>` for a button. The host overlay marks its
 * controls with the same action (`data-stick`, `data-action`). Any action name (1 to 32 characters) is allowed.
 */
export const controlKeySchema = z.string().regex(/^(stick|button):.{1,32}$/su);
export type ControlKey = `stick:${string}` | `button:${string}`;

/** Where one control sits: its centre as fractions of the screen, and its size against the host's default. */
export const controlPlaceSchema = z.strictObject({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  size: z.number().min(0.5).max(2).optional(),
});
export type ControlPlace = z.infer<typeof controlPlaceSchema>;

const placementSchema = z.record(controlKeySchema, controlPlaceSchema);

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
});
export type ControllerLayout = z.infer<typeof controllerLayoutSchema>;

/** The stored layout when it is valid for this version, else nothing, so the game's own controls show. */
export function readControllerLayout(value: unknown): ControllerLayout | undefined {
  return controllerLayoutSchema.safeParse(value).data;
}
