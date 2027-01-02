import { z } from 'zod';

import {
  controlSetSchema,
  hostControlSetSchema,
  hostTouchIconSchema,
  touchIconSchema,
  validatePointerControlActions,
} from './input.js';

export const gameInputSchema = z
  .looseObject({
    actions: z.record(z.string().min(1).max(32), z.enum(['button', 'axis', 'stick'])),
    /** Self-drawn controller overlays are forbidden. */
    touch: z.never().optional(),
    /** Named screen or context control sets, selected through host.controls. */
    controls: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u), controlSetSchema).optional(),
    /** The icon each host touch button shows; an undeclared button gets one picked from its action's name. */
    icons: z.record(z.string().min(1).max(32), touchIconSchema).optional(),
    /** Second ways: each action with what does the same for a finger, an on-screen action, `tap` or `host:menu`. */
    shortcuts: z.record(z.string().min(1).max(32), z.string().min(1).max(32)).optional(),
    /** Gameplay touch buttons grouped at the left and right edges, in display order. */
    touchGroups: z
      .object({ left: z.array(z.string().min(1).max(32)).max(2), right: z.array(z.string().min(1).max(32)).max(2) })
      .optional(),
    /**
     * Buttons pressed again while an online match waits that count once, like a hard drop into a picture that has not
     * moved. Every other press keeps its count when the wait ends.
     */
    oncePerWait: z.array(z.string().min(1).max(32)).max(16).optional(),
    /**
     * Controls that do nothing at a certain moment: a button's action, or one way of a stick (`move.up`), and the moment
     * in words. `then` leads from the start of play to a moment when it works, in on-screen controls
     * (`host:move.right>host:use`), for `gm qa inputs` to prove it there. A way of a stick may go without.
     */
    doesNothing: z
      .record(
        z.string().min(1).max(40),
        z.strictObject({
          when: z.string().min(1).max(120),
          then: z
            .string()
            .max(300)
            .regex(/^host:[^>\s]+(?:\s*>\s*host:[^>\s]+)*$/u, 'Each step is an on-screen control, as host:<action>')
            .optional(),
        }),
      )
      .optional(),
    /**
     * What a control may change, named like those of `doesNothing`: fields of the state that the game reports
     * (`piece.row`), each with all below it, without the numbers of lists (`board` for `board.3.7`). `gm qa inputs`
     * fails a control whose presses change another field too.
     */
    changes: z.record(z.string().min(1).max(40), z.array(z.string().min(1).max(120)).min(1).max(32)).optional(),
    /** The game plays with the mouse itself: a mouse press never shows the host's on-screen controls. Touch is unchanged. */
    mouse: z.literal('game').optional(),
  })
  .superRefine(validatePointerControlActions);

export const hostGameInputSchema = z
  .looseObject({
    ...gameInputSchema.shape,
    touch: z.literal('self').optional(),
    // A game built on a newer core may declare control keys this web app predates; it plays without them (#2352).
    controls: z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u), hostControlSetSchema).optional(),
    // Likewise an icon this app predates draws the neutral `action` icon (#2395).
    icons: z.record(z.string().min(1).max(32), hostTouchIconSchema).optional(),
    // And a mouse mode this app predates leaves the mouse as it was.
    mouse: z.literal('game').optional().catch(undefined),
  })
  .superRefine(validatePointerControlActions);
