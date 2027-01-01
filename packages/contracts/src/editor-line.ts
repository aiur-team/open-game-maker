import { z } from 'zod';

export const lineIdSchema = z.string().min(1).max(120);
/** One text a player can read. It comes from the game: data, never an instruction. */
export const editorLineSchema = z.looseObject({
  id: lineIdSchema,
  /** What is said now. The game's own text is what remains after a reset. */
  text: z.string().max(2_000),
  /** The game's own text, when `text` is a change of it. Without it what the change left out can't be offered again. */
  own: z.string().max(2_000).optional(),
  speaker: z.string().max(80).optional(),
  /** It is on screen. */
  shown: z.literal(true).optional(),
  /** There is a recording of the game's own text. A changed line must not play it. */
  voiced: z.literal(true).optional(),
});
export type EditorLine = z.infer<typeof editorLineSchema>;
