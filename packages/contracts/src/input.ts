import { z } from 'zod';

import { HOST_BUTTONS } from './host-buttons.js';

export { HOST_BUTTONS, type HostButton } from './host-buttons.js';

/** Room ceiling is 8 players (D-ROOMS), so indexes run 0..7. */
export const MAX_PLAYERS = 8;
export const MAX_ACTIONS_PER_FRAME = 32;
export const TOUCH_CONTROLS_CAPABILITY = 'host.pointerTouch.v1';
/** The host forwards touches on the game from any control set, not only from a pointer set. */
export const TOUCH_SURFACE_CAPABILITY = 'host.touchSurface.v1';
export const MAX_TOUCH_CONTACTS = 10;
export const MAX_TOUCH_ID = 2147483647;
export const MAX_TOUCH_BATCH = 256;

export const hostButtonSchema = z.enum(HOST_BUTTONS);
export const HOST_STICK_BINDINGS = ['leftStick', 'rightStick', 'dpad', 'faceDiamond'] as const;
export const hostBindingSchema = z.union([hostButtonSchema, z.enum(HOST_STICK_BINDINGS)]);
export type HostBinding = z.infer<typeof hostBindingSchema>;

export const vec3Schema = z.tuple([z.number(), z.number(), z.number()]);
export type Vec3 = z.infer<typeof vec3Schema>;

export const insetsSchema = z.looseObject({
  top: z.number(),
  right: z.number(),
  bottom: z.number(),
  left: z.number(),
});
export type Insets = z.infer<typeof insetsSchema>;

/**
 * A held button, an axis, or a stick. Sticks are screen space for every source (keyboard, touch stick, d-pad,
 * gamepad): +x is right and +y is down, so pushing up gives `{ x: 0, y: -1 }`.
 */
export const actionValueSchema = z.union([z.boolean(), z.number(), z.looseObject({ x: z.number(), y: z.number() })]);
export type ActionValue = z.infer<typeof actionValueSchema>;

export const touchContactSchema = z.strictObject({
  kind: z.enum(['start', 'move', 'end', 'cancel']),
  id: z.number().int().min(0).max(MAX_TOUCH_ID),
  position: z.strictObject({ x: z.number().min(0).max(1), y: z.number().min(0).max(1) }),
});
export type TouchContact = z.infer<typeof touchContactSchema>;

export const menuPadSchema = z.looseObject({
  south: z.boolean(),
  east: z.boolean(),
  /** From the D-pad or the left stick. */
  direction: z.enum(['up', 'down', 'left', 'right']).nullable(),
  confirm: z.enum(['south', 'east']),
});
export type MenuPad = z.infer<typeof menuPadSchema>;

export const actionFrameSchema = z.looseObject({
  playerIndex: z
    .number()
    .int()
    .min(0)
    .max(MAX_PLAYERS - 1),
  tick: z.number().int().min(0),
  source: z.enum(['keyboard', 'pointer', 'touch', 'gamepad', 'network']),
  /** Identifies the browser pad and its physical bindings when both frames can read the same device. */
  browserGamepad: z
    .strictObject({
      deviceIndex: z.number().int().nonnegative(),
      bindings: z.record(z.string(), z.string()),
      /** Monotonic sample time in milliseconds, translated to a shared origin. */
      sampledAt: z.number().nonnegative().optional(),
    })
    .optional(),
  /**
   * What the pad's menu buttons do whatever the control set: `confirm` names the one that confirms, the other goes back.
   * Not an action: only the SDK's menus read it. Left out while none of it is held.
   */
  menuPad: menuPadSchema.optional(),
  /** Release pending input when the host changes or hides a control set. */
  cancelPending: z.boolean().optional(),
  /** The named action carrying relative mouse motion for this input sample. */
  relativeLook: z.string().min(1).max(32).optional(),
  /** Ordered contacts from a control set with `touchEvents`. */
  touches: z.array(touchContactSchema).min(1).max(MAX_TOUCH_BATCH).optional(),
  actions: z
    .record(z.string().min(1).max(32), actionValueSchema)
    .refine((actions) => Object.keys(actions).length <= MAX_ACTIONS_PER_FRAME, {
      message: `at most ${MAX_ACTIONS_PER_FRAME} actions per frame`,
    }),
});
export type ActionFrame = z.infer<typeof actionFrameSchema>;

export const viewIdSchema = z.enum(['iso', 'topdown', 'side', 'follow', 'fps', 'orbit', 'fixed']);
export type ViewId = z.infer<typeof viewIdSchema>;

/** Data half of a rig, so a manifest can declare overrides later. */
export const rigInputMappingSchema = z.looseObject({
  keyboard: z.record(z.string(), z.string()),
  touch: z.enum(['stick', 'two-stick', 'tap']),
  gamepad: z.record(z.string(), hostBindingSchema),
  pointerLock: z.boolean(),
  pointer: z.object({ buttons: z.record(z.string(), z.string()) }).optional(),
});
export type RigInputMapping = z.infer<typeof rigInputMappingSchema>;

/**
 * Named host control set for the current screen or context. `none` hides controls and `gameplay` is the default.
 */
export const controlsLayoutSchema = z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/u);
export type ControlsLayout = z.infer<typeof controlsLayoutSchema>;

export const POINTER_CONTROLS_CAPABILITY = 'host.pointerControls.v1';

const pointerAction = z.string().min(1).max(32);
export const pointerControlsSchema = z
  .strictObject({
    position: pointerAction,
    primary: pointerAction,
    secondary: pointerAction,
    drag: pointerAction,
    zoom: pointerAction,
  })
  .refine((pointer) => new Set(Object.values(pointer)).size === 5, 'Pointer action IDs must be distinct');
export type PointerControls = z.infer<typeof pointerControlsSchema>;

const pcPointerControlsSchema = z.strictObject({ walk: pointerAction, look: pointerAction });
export type PcPointerControls = z.infer<typeof pcPointerControlsSchema>;

const pointerActionKinds = {
  position: 'stick',
  primary: 'button',
  secondary: 'button',
  drag: 'button',
  zoom: 'axis',
} as const;
const pointerActionFields = Object.keys(pointerActionKinds) as (keyof PointerControls)[];

export function validatePointerControlActions(
  inputs: {
    actions: Record<string, string>;
    controls?: Record<string, { pointer?: PointerControls; pc?: PcPointerControls }>;
  },
  ctx: z.RefinementCtx,
): void {
  for (const [name, { pointer, pc }] of Object.entries(inputs.controls ?? {})) {
    if (!pointer) continue;
    for (const field of pointerActionFields) {
      const expected = pointerActionKinds[field];
      if (inputs.actions[pointer[field]] !== expected) {
        ctx.addIssue({
          code: 'custom',
          path: ['controls', name, 'pointer', field],
          message: `Pointer ${field} must name a declared ${expected} action`,
        });
      }
    }
    if (!pc) continue;
    for (const field of ['walk', 'look'] as const) {
      if (inputs.actions[pc[field]] !== 'stick') {
        ctx.addIssue({
          code: 'custom',
          path: ['controls', name, 'pc', field],
          message: `PC ${field} must name a declared stick action`,
        });
      }
    }
  }
}

/** The shared icons the host touch overlay draws on its buttons; a manifest maps button actions to them. */
export const touchIconSchema = z.enum([
  'attack',
  'talk',
  'run',
  'heavy-attack',
  'block',
  'roll',
  'use',
  'cast',
  'potion',
  'heart',
  'flame',
  'map',
  'inventory',
  'jump',
  'confirm',
  'back',
  'rotate-cw',
  'rotate-ccw',
  'down',
  'hard-drop',
  'left',
  'right',
  'swap',
  'pause',
  'action',
]);
export type TouchIcon = z.infer<typeof touchIconSchema>;

/**
 * The host's read of a declared icon: a name this web app predates (a game built on a newer core) draws the neutral
 * `action` icon instead of failing the whole set (#2395, like unknown keys in core #2352). Still a string.
 */
export const hostTouchIconSchema = z.string().min(1).max(32).pipe(touchIconSchema.catch('action'));
/* Emitted JSON Schema states the input the host accepts, not the enum the fallback yields. */
hostTouchIconSchema._zod.toJSONSchema = () => ({ type: 'string', minLength: 1, maxLength: 32 });

/** Where a button sits instead of the cluster: `bottom-center`, or vertically centred at the left or right edge. */
export const buttonPositionSchema = z.enum(['bottom-center', 'mid-left', 'mid-right']);

/** The host's read of a button position: one this web app predates leaves the button in its cluster (#2395). */
export const hostButtonPositionSchema = z
  .string()
  .min(1)
  .max(32)
  .transform((position) => buttonPositionSchema.safeParse(position).data);
hostButtonPositionSchema._zod.toJSONSchema = () => ({ type: 'string', minLength: 1, maxLength: 32 });

/** A slot of the standard face-button diamond. */
export const diamondSlotSchema = z.enum(['top', 'left', 'right', 'bottom']);
export type DiamondSlot = z.infer<typeof diamondSlotSchema>;

/** The host's read of a diamond slot: one this web app predates leaves the button to fill the next free slot. */
const hostDiamondSlotSchema = z
  .string()
  .min(1)
  .max(32)
  .transform((slot) => diamondSlotSchema.safeParse(slot).data);
hostDiamondSlotSchema._zod.toJSONSchema = () => ({ type: 'string', minLength: 1, maxLength: 32 });

/** How a set arranges its buttons: today's `cluster`, or the standard `diamond` (top, left, right, bottom). */
export const buttonLayoutSchema = z.enum(['cluster', 'diamond']);

/** The host's read of a button layout: one this web app predates keeps the cluster. */
const hostButtonLayoutSchema = z
  .string()
  .min(1)
  .max(32)
  .transform((layout) => buttonLayoutSchema.safeParse(layout).data);
hostButtonLayoutSchema._zod.toJSONSchema = () => ({ type: 'string', minLength: 1, maxLength: 32 });

/** One host touch button in a control set. */
const controlButtonShape = {
  action: z.string().min(1).max(32),
  icon: touchIconSchema,
  label: z.string().min(1).max(80),
  behavior: z.enum(['tap', 'hold']),
  /**
   * The screen edge for this button in a `tap` set; sided buttons line up at their edge in display order. In such a set,
   * a button without a side that has a `slot` or `position` takes that place instead, clear of the edge rows.
   */
  side: z.enum(['left', 'right']).optional(),
  /**
   * `bottom-center` pins the button at the bottom middle of the screen instead of the button cluster; `mid-left` and
   * `mid-right` stand it at that edge, about halfway up, clear of the sticks (mirrored for left hands).
   */
  position: buttonPositionSchema.optional(),
  /** A stick action a drag from this button steers while it is held (turn while blocking). */
  dragStick: z.string().min(1).max(32).optional(),
  /** In a diamond, the slot this button takes; buttons without one fill the free slots in declared order. */
  slot: diamondSlotSchema.optional(),
  /** In a diamond, draw this button bigger. */
  primary: z.boolean().optional(),
};

const controlSetShape = {
  layout: z.enum(['stick', 'two-stick', 'dpad', 'tap']),
  /** `cluster` (the default for a declared set) or `diamond`; a game with no control set gets the diamond. */
  buttonLayout: buttonLayoutSchema.optional(),
  /** A pointer set keeps the tap layout so hosts predating pointer support can still read it. */
  kind: z.literal('pointer').optional(),
  pointer: pointerControlsSchema.optional(),
  /** Forward real touch contacts: a pointer set's instead of its trackpad, any other set's from behind its controls. */
  touchEvents: z.boolean().optional(),
  /**
   * The set the host draws instead while the screen is wider than tall. The game goes on asking for this one, and a
   * controller keeps this one's buttons.
   */
  landscape: controlsLayoutSchema.optional(),
  /** Button actions with no on-screen button in this set; a controller gives them its free buttons, in this order. */
  padButtons: z.array(z.string().min(1).max(32)).max(8).optional(),
  /** Desktop pointer sets can use named walk and relative look actions. */
  pc: pcPointerControlsSchema.optional(),
  stick: z.string().min(1).max(32).optional(),
  secondStick: z.string().min(1).max(32).optional(),
  /** `floating` (the default) re-centres the first stick under the thumb anywhere in its zone; `fixed` keeps it put. */
  stickMode: z.enum(['floating', 'fixed']).optional(),
  /** The floating stick's zone, as fractions of the screen from its lower corner; defaults to half by half. */
  stickZone: z.strictObject({ width: z.number().min(0.2).max(0.5), height: z.number().min(0.2).max(1) }).optional(),
  /** `floating` re-centres the second stick under the thumb anywhere in its zone (lower right); `fixed` (the default) keeps it put. */
  secondStickMode: z.enum(['floating', 'fixed']).optional(),
  /** The floating second stick's zone, as fractions of the screen from its lower corner; defaults to half by half. */
  secondStickZone: z
    .strictObject({ width: z.number().min(0.2).max(0.5), height: z.number().min(0.2).max(1) })
    .optional(),
  /** A button action a quick tap on the floating second stick fires (little travel, short press); a drag still aims. */
  secondStickTap: z.string().min(1).max(32).optional(),
};

function validatePointerSet(
  set: { layout: string; kind?: 'pointer'; pointer?: PointerControls; pc?: PcPointerControls; padButtons?: string[] },
  ctx: z.RefinementCtx,
): void {
  if (set.pointer && set.padButtons) {
    ctx.addIssue({ code: 'custom', path: ['padButtons'], message: 'A pointer set has a fixed controller map' });
  }
  if ((set.kind === 'pointer') !== !!set.pointer) {
    ctx.addIssue({ code: 'custom', path: ['pointer'], message: 'Pointer metadata and kind must be declared together' });
  }
  if (set.kind === 'pointer' && set.layout !== 'tap') {
    ctx.addIssue({ code: 'custom', path: ['layout'], message: 'Pointer controls require the tap layout' });
  }
  if (set.pc) {
    if (!set.pointer) ctx.addIssue({ code: 'custom', path: ['pc'], message: 'PC controls require a pointer set' });
    else if (new Set([...Object.values(set.pointer), set.pc.walk, set.pc.look]).size !== 7)
      ctx.addIssue({ code: 'custom', path: ['pc'], message: 'PC and cursor action IDs must be distinct' });
  }
}

function validateDiamond(
  set: {
    layout?: string;
    buttonLayout?: string;
    buttons: { side?: string; slot?: string; primary?: boolean; position?: string }[];
  },
  ctx: z.RefinementCtx,
): void {
  /* In a sided tap set only the buttons with a slot form the diamond; the rest line up at their edge. */
  const sided = set.layout === 'tap' && set.buttons.some((button) => button.side);
  const placed = set.buttons.filter((button) => !button.position && !(sided && (button.side || !button.slot)));
  const slots = placed.flatMap((button) => (button.slot ? [button.slot] : []));
  if (set.buttonLayout !== 'diamond') {
    if (slots.length || set.buttons.some((button) => button.primary))
      ctx.addIssue({ code: 'custom', path: ['buttonLayout'], message: 'Slots and primary need the diamond layout' });
    return;
  }
  if (placed.length > 4)
    ctx.addIssue({ code: 'custom', path: ['buttons'], message: 'A diamond holds at most four buttons' });
  if (new Set(slots).size !== slots.length)
    ctx.addIssue({ code: 'custom', path: ['buttons'], message: 'Each diamond slot holds one button' });
  if (set.buttons.filter((button) => button.primary).length > 1)
    ctx.addIssue({ code: 'custom', path: ['buttons'], message: 'A diamond has at most one primary button' });
}

// Zod refinements are not emitted automatically; preserve this dependency for JSON Schema consumers too.
const touchPointerJson = {
  allOf: [
    {
      if: { properties: { touchEvents: { const: true }, pointer: {} }, required: ['touchEvents', 'pointer'] },
      then: { properties: { kind: { const: 'pointer' } }, required: ['kind'] },
    },
  ],
};

/**
 * A named set describes the controls the host presents on one game screen or context. Strict, so a build catches a
 * misspelt key; the host reads published manifests with `hostControlSetSchema`.
 */
export const controlSetSchema = z
  .strictObject({
    ...controlSetShape,
    buttons: z.array(z.strictObject(controlButtonShape)).max(5),
  })
  .superRefine(validatePointerSet)
  .superRefine(validateDiamond)
  .meta(touchPointerJson);
export type ControlSet = z.infer<typeof controlSetSchema>;

const hostControlKindSchema = z
  .string()
  .min(1)
  .max(32)
  .transform((kind): 'pointer' | undefined => (kind === 'pointer' ? kind : undefined));
hostControlKindSchema._zod.toJSONSchema = () => ({ type: 'string', minLength: 1, maxLength: 32 });

/**
 * The host's read of a control set: keys it does not know (a game built on a newer core than the deployed web app)
 * pass through and are ignored, so the game plays with today's controls; known keys keep their types (core #2352).
 */
export const hostControlSetSchema = z
  .looseObject({
    ...controlSetShape,
    kind: hostControlKindSchema.optional(),
    buttonLayout: hostButtonLayoutSchema.optional(),
    buttons: z
      .array(
        z.looseObject({
          ...controlButtonShape,
          icon: hostTouchIconSchema,
          position: hostButtonPositionSchema.optional(),
          slot: hostDiamondSlotSchema.optional(),
        }),
      )
      .max(5),
  })
  .superRefine(validatePointerSet)
  .meta(touchPointerJson);
export type HostControlSet = z.infer<typeof hostControlSetSchema>;

const knownSetKeys = new Set([...Object.keys(controlSetShape), 'buttons']);
const knownButtonKeys = new Set(Object.keys(controlButtonShape));

/** Paths of control set and button keys the host does not know, such as `gameplay.buttons[1].dragStick`. */
export function unknownControlKeys(controls: Record<string, unknown> | undefined): string[] {
  const unknown: string[] = [];
  for (const [name, set] of Object.entries(controls ?? {})) {
    if (!set || typeof set !== 'object') continue;
    for (const key of Object.keys(set)) if (!knownSetKeys.has(key)) unknown.push(`${name}.${key}`);
    const buttons = (set as { buttons?: unknown }).buttons;
    if (!Array.isArray(buttons)) continue;
    buttons.forEach((button: unknown, index) => {
      if (!button || typeof button !== 'object') return;
      for (const key of Object.keys(button)) {
        if (!knownButtonKeys.has(key)) unknown.push(`${name}.buttons[${index}].${key}`);
      }
    });
  }
  return unknown;
}

/** Every set as a screen of this shape draws it: one wider than tall gets the set that `landscape` names. */
export function controlsFor<Set extends { landscape?: string }>(
  controls: Record<string, Set>,
  landscape: boolean,
): Record<string, Set> {
  if (!landscape) return controls;
  const drawn = (set: Set) =>
    set.landscape && Object.hasOwn(controls, set.landscape) ? controls[set.landscape]! : set;
  return Object.fromEntries(Object.entries(controls).map(([name, set]) => [name, drawn(set)]));
}

/** The sets a game asks for, as `controlsFor` gives them: without those that only stand in for another sideways. */
export function askedControls<Set extends { landscape?: string }>(
  controls: Record<string, Set>,
  landscape = false,
): Record<string, Set> {
  const standIns = new Set(Object.values(controls).map((set) => set.landscape));
  return Object.fromEntries(Object.entries(controlsFor(controls, landscape)).filter(([name]) => !standIns.has(name)));
}

/** One instance per local player; implemented by OGM-025. */
export interface CameraRig {
  id: ViewId;
  dimension: '2d' | '3d';
  attach(target: { position(): Vec3 }, playerIndex: number): void;
  update(dt: number, frame: ActionFrame): void;
  occlusion: 'none' | 'cutaway' | 'fade' | 'collide';
  inputMapping: RigInputMapping;
  worldToScreen(p: Vec3): { x: number; y: number } | null;
}

export const inputSchemas = {
  'input.v1': actionFrameSchema,
} satisfies Record<'input.v1', z.ZodType>;
