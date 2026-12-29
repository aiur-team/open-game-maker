import { z } from 'zod';

/**
 * The running scene's HD-2D document (`Hd2dSceneConfig`) and the biome and weather it is shown in; `doc: null` when the
 * scene has none. Sent when the game creates or drops its HD-2D and after each `hd2d.apply`.
 */
export const hd2dReportSchema = z.looseObject({
  doc: z.unknown(),
  /** The scene's name in the control with the `hd2d` widget. Without one its light can't be saved there. */
  id: z.string().max(64).optional(),
  /** The game's own document, which it has again when the saved one is taken off. */
  base: z.unknown().optional(),
  biome: z.string().max(64).optional(),
  weather: z.string().max(64).optional(),
});
