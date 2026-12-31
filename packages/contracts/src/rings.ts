import { z } from 'zod';

/** What the ring around a placed thing says. */
const ringState = z.enum(['selected', 'locked', 'refused']);

/** The ring around a placed thing that the editor selected (`GameInstance.drawRings`). */
export type EditorRing = {
  /** As `worldToScreen` gets it. */
  id: string;
  state: z.infer<typeof ringState>;
  /**
   * Only while it is in the creator's hand: the ring's middle, 0..1 of the frame, or beyond it. Otherwise it is at the
   * thing's feet, where `worldToScreen` says.
   */
  at?: { x: number; y: number };
  /** The whole ring across and down, in CSS pixels of the frame. A game with a real floor takes `width` and lays it flat. */
  width: number;
  height: number;
  /** The line: its thickness in the same pixels, and its color as #rrggbb. */
  line: number;
  color: string;
};

export const ringsMessageSchema = z.looseObject({
  rings: z
    .array(
      z.looseObject({
        id: z.string().min(1).max(200),
        state: ringState,
        at: z.looseObject({ x: z.number(), y: z.number() }).optional(),
        width: z.number().positive(),
        height: z.number().positive(),
        line: z.number().positive(),
        color: z.string().regex(/^#[0-9a-f]{6}$/u),
      }),
    )
    .max(500),
});
export const ringsAnswerSchema = z.looseObject({ drawn: z.boolean() });
