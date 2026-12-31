import { z } from 'zod';

/** One drag of one thing: a new number each time it comes over the game. */
const hold = z.number().int().nonnegative();
const position = z.tuple([z.number(), z.number(), z.number()]);

/** Over a spot it may take or may not, then how it left the creator's hand. */
export type HeldState = 'over' | 'refused' | 'dropped' | 'cancelled';

/** What a game is told about the thing held over it (`GameInstance.drawHeld`). */
export type HeldThing = {
  /** As `screenToWorld` and `validatePlacement` get it. */
  prefab: string;
  /** The catalogue asset behind the card, when it is one. */
  asset?: string;
  /** The placed thing it is, while the creator moves one. A thing from a card has none. */
  id?: string;
  /** The pointed spot, 0..1 of the frame. */
  screen: { x: number; y: number };
  /** Where it would stand, or null where the game has no floor there. */
  position: [number, number, number] | null;
  state: HeldState;
};

export const heldMessageSchema = z.union([
  z.looseObject({ hold, end: z.enum(['dropped', 'cancelled']) }),
  z.looseObject({
    hold,
    prefab: z.string().min(1),
    asset: z.string().min(1).optional(),
    /** The placed thing that is moved, so the game can take it off its place meanwhile. */
    id: z.string().min(1).optional(),
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    /** Ask `validatePlacement` too, as the level does; the arena only asks for a floor. */
    check: z.boolean().optional(),
    /** The editor's snap grid, when snapping is on. */
    grid: z.number().positive().optional(),
  }),
]);
export type HeldMessage = z.infer<typeof heldMessageSchema>;
export type HeldMove = Extract<HeldMessage, { prefab: string }>;
export type HeldEnd = 'dropped' | 'cancelled';

export const heldAnswerSchema = z.looseObject({ drawn: z.boolean(), position: position.nullable(), ok: z.boolean() });
export type HeldAnswer = z.infer<typeof heldAnswerSchema>;
