import { z } from 'zod';

export const uiLibraryPathSchema = z
  .string()
  .max(1024)
  .regex(/^ui-library\/(?!\.)[^/\\?#%\p{Cc}]+\.html$/u);
export const GAME_BUILD_MAX_ARCHIVE_ENTRIES = 20_000;

/* Manifest labels are rendered as text by consumers (A4 §4 rule 3); the cap keeps them bounded. */
export const manifestLabelSchema = z.string().min(1).max(200);

/** A game's own credits, one line each ("Levels by Ada Example"). Its credits page shows them before the packs. */
export const gameCreditsSchema = z.array(z.string().trim().min(1).max(80)).max(40);

/** Ignore unsupported values for fields that were previously loose in pinned builds. */
export function compatibleManifestField<T extends z.ZodType>(schema: T) {
  const field = z.unknown().transform((value) => schema.safeParse(value).data);
  field._zod.toJSONSchema = () => ({});
  return field.optional();
}

/** Menu, pause and countdown screens a trailer must not show, besides elements marked `data-gm-menu`. */
export const gameMenusSchema = z.strictObject({
  /** CSS selectors of menu elements; a visible match marks the frame as a menu. */
  selectors: z.array(z.string().min(1).max(256)).max(32).optional(),
  /** `location.pathname` or `location.hash` values that are menu screens. */
  routes: z.array(z.string().min(1).max(256)).max(32).optional(),
});

/**
 * Coming back to a game (OGM owns the rule; a game only names its run). `run` lists the top-level save fields that
 * make up a game in progress. A start hands them over only while the save is younger than `validFor` (`10m`, `2h`,
 * `1d`; default 10 minutes); an older save starts without them, so the game opens at its title with every score and
 * setting kept. Without this block the host keeps a game's save whole.
 */
export const gameComeBackSchema = z.strictObject({
  run: z.array(z.string().min(1).max(64)).min(1).max(16),
  validFor: z
    .string()
    .regex(/^[1-9][0-9]{0,3}[mhd]$/u)
    .optional(),
});

/** A scenario's name: `wave-3`, or grouped as `town/lantern-dusk`. It travels in a URL as `?scenario=`. */
export const SCENARIO_NAME = /^[a-z0-9][a-z0-9_-]{0,63}(?:\/[a-z0-9][a-z0-9_-]{0,63})?$/u;
export const scenarioNameSchema = z.string().regex(SCENARIO_NAME);

/** Maximum description length for the two-line games list. */
export const GAME_DESCRIPTION_MAX_LENGTH = 30;
export const gameDescriptionSchema = z
  .string()
  .min(1)
  .max(GAME_DESCRIPTION_MAX_LENGTH)
  .regex(/^[^\r\n]+$/u);

/** Browser features a WebAssembly build needs before it starts downloading its engine. */
export const wasmRuntimeSchema = z.strictObject({
  family: z.enum(['wasm', 'emscripten', 'teavm']),
  features: z
    .array(z.enum(['simd', 'bulk-memory']))
    .max(2)
    .optional(),
  threads: z.boolean().optional(),
  webgl: z.boolean().optional(),
  webgl2: z.boolean().optional(),
});

export const gameOptionsSchema = z
  .array(
    z.union([
      z.looseObject({
        id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
        label: manifestLabelSchema,
        kind: z.literal('toggle'),
        default: z.boolean(),
      }),
      z
        .looseObject({
          id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
          label: manifestLabelSchema,
          kind: z.literal('choice'),
          default: z.string().max(64),
          choices: z
            .array(z.looseObject({ value: z.string().max(64), label: manifestLabelSchema }))
            .min(1)
            .max(20),
        })
        .refine(
          (option) =>
            option.choices.some((choice) => choice.value === option.default) &&
            new Set(option.choices.map((choice) => choice.value)).size === option.choices.length,
          'Choice values must be unique and include the default',
        ),
      z
        .looseObject({
          id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
          label: manifestLabelSchema,
          kind: z.literal('number'),
          default: z.number(),
          min: z.number(),
          max: z.number(),
          step: z.number().positive(),
        })
        .refine(
          (option) =>
            option.min <= option.max &&
            option.default >= option.min &&
            option.default <= option.max &&
            Math.abs(
              (option.default - option.min) / option.step - Math.round((option.default - option.min) / option.step),
            ) < 1e-9,
          'Number default must be within bounds and aligned to step',
        ),
    ]),
  )
  .max(20)
  .refine(
    (options) => new Set(options.map((option) => option.id)).size === options.length,
    'Option IDs must be unique',
  );

export const gameModesSchema = z
  .array(
    z.looseObject({
      id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
      label: manifestLabelSchema,
      tap: z
        .string()
        .min(1)
        .max(200)
        .refine((tap) => tap.split('>').every((text) => text.trim() !== ''), 'Tap path has an empty step'),
    }),
  )
  .min(1)
  .max(12)
  .refine((modes) => new Set(modes.map((mode) => mode.id)).size === modes.length, 'Mode IDs must be unique');

/* An on-screen control is not the game's own button; `host:done` only takes a text. */
const START_STEP = /^(?!host:(?!done$)).+$/u;
const stepsOf = (path: string) => path.split('>').map((step) => step.trim());

/**
 * How a player starts the game from its title, which the input check of every release plays (#4531). `tap` is what a
 * finger or a mouse presses on the game's own picture: the text on a button, on a canvas `hit:<name>` (the rectangle that
 * the game's `__gmHitAreas[name]()` gives, null while it is not shown) or `@x,y` (fractions of the canvas),
 * `type:<name>` where the game asks for text, `host:done` to take it. `then` goes on into play and may use the
 * on-screen controls (`host:<action>`). `keys` (key codes) and `pad` (button names) are the same start without a
 * pointer; left out, each step is Enter, or the button at the bottom of the controller.
 */
export const gameStartSchema = z.looseObject({
  tap: z
    .string()
    .min(1)
    .max(200)
    .refine(
      (path) => stepsOf(path).every((step) => START_STEP.test(step)),
      'A start step is on the game itself, not on an on-screen control',
    ),
  then: z.string().min(1).max(300).optional(),
  keys: z.string().min(1).max(200).optional(),
  pad: z.string().min(1).max(200).optional(),
});
export type GameStart = z.infer<typeof gameStartSchema>;

export const gameScreensSchema = z
  .array(
    z.looseObject({
      id: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/),
      tap: z
        .string()
        .min(1)
        .max(200)
        .refine((tap) => tap.split('>').every((text) => text.trim() !== ''), 'Tap path has an empty step'),
      /** The path ends on the title or main menu (past a splash screen): no Back is expected there. */
      root: z.boolean().optional(),
    }),
  )
  .max(8)
  .refine(
    (screens) => new Set(screens.map((screen) => screen.id)).size === screens.length,
    'Screen IDs must be unique',
  );

/** How a player gets into the game, and to its other screens. */
export const gameWaysManifestFields = {
  /** How a player starts the game; without it the first mode's or the play area's tap path counts. */
  start: gameStartSchema.optional(),
  /**
   * Screens other than the title and live play that no mode path passes through (an online lobby, settings, results),
   * each with the game text tapped from the title to reach it. The Back check walks them.
   */
  screens: gameScreensSchema.optional(),
};

/**
 * The screens that must show Back: every step a mode's tap path passes through before play, and each declared screen.
 */
export function backScreens(manifest: {
  modes?: readonly { id?: string; tap?: string }[];
  screens?: readonly { id: string; tap: string; root?: boolean }[];
}): { id: string; tap: string[] }[] {
  const steps = (tap: string) => tap.split('>').map((text) => text.trim());
  const screens = new Map<string, { id: string; tap: string[] }>();
  for (const screen of manifest.screens ?? [])
    screens.set(steps(screen.tap).join('>'), { id: screen.id, tap: steps(screen.tap) });
  for (const mode of manifest.modes ?? []) {
    const path = mode.tap ? steps(mode.tap) : [];
    for (let length = 1; length < path.length; length += 1) {
      const tap = path.slice(0, length);
      const key = tap.join('>');
      if (!screens.has(key)) screens.set(key, { id: key, tap });
    }
  }
  for (const screen of manifest.screens ?? []) if (screen.root) screens.delete(steps(screen.tap).join('>'));
  return [...screens.values()];
}

export const assetBudgetsSchema = z.looseObject({
  /** Per-group download budgets in bytes, as read by the asset builder. */
  lazy: z
    .record(
      z.string(),
      z
        .looseObject({
          mobile: z.number().nonnegative().nullish(),
          desktop: z.number().nonnegative().nullish(),
          /** Longest texture side in px, for a picture that needs it, such as a board map. */
          maxTexture: z.number().positive().nullish(),
        })
        .nullable(),
    )
    .nullish(),
});
