import { z } from 'zod';

import { lockAssetIdSchema } from './assets.js';
import { lookGroupSchema, lookKindIdSchema, MAX_LOOKS, type LookKind } from './looks.js';
import { manifestLabelSchema as label } from './game-manifest-fields.js';

const help = z.string().max(200);

export const selectorSchema = z.looseObject({
  tag: z.string().optional(),
  prefab: z.string().optional(),
  ids: z.array(z.string()).optional(),
  where: z.record(z.string(), z.unknown()).optional(),
});
export type Selector = z.infer<typeof selectorSchema>;

export type Widget =
  | { kind: 'slider'; min: number; max: number; step?: number; unit?: string }
  | { kind: 'toggle' }
  | { kind: 'choice'; options: { value: string; label: string; icon?: string }[] }
  | { kind: 'color'; palette?: string[] }
  | { kind: 'count'; min: number; max: number; semantics: 'param' | 'instances'; prefab?: string }
  | { kind: 'text'; maxLength: number }
  | {
      kind: 'asset';
      assetKind: 'animation' | 'music' | 'sfx';
      rigId?: string;
      list?: boolean;
      names?: Record<string, string>;
    }
  | { kind: 'place'; prefab: string }
  | { kind: 'looks'; kinds: LookKind[] }
  | { kind: 'path' }
  | { kind: 'tilemap'; tileset: string }
  | { kind: 'rule'; template: string; slots: Record<string, Widget> }
  | { kind: 'custom'; renderer: 'game-overlay'; id: string };

export const sliderWidgetSchema = z.looseObject({
  kind: z.literal('slider'),
  min: z.number(),
  max: z.number(),
  step: z.number().positive().optional(),
  unit: z.string().max(16).optional(),
});
export const toggleWidgetSchema = z.looseObject({ kind: z.literal('toggle') });
export const choiceWidgetSchema = z.looseObject({
  kind: z.literal('choice'),
  options: z.array(z.looseObject({ value: z.string(), label, icon: z.string().max(200).optional() })).min(1),
});
export const assetWidgetSchema = z.looseObject({
  kind: z.literal('asset'),
  assetKind: z.enum(['animation', 'music', 'sfx']),
  rigId: z.string().min(1).max(200).optional(),
  /**
   * The value is a list of different picks, such as the songs a floor shuffles, instead of one. The editor can take the
   * last track out of a sound slot, so a game must accept `[]` for a music or sfx pool and `null` for a single music or
   * sfx slot, and play nothing there. An animation slot always has a pick.
   */
  list: z.boolean().optional(),
  /** The game's own names for assets it offers here, by asset id, such as "Battle 1". Others keep the catalogue's. */
  names: z.record(lockAssetIdSchema, label).optional(),
});

/** Colours of the game's figures, by kind and by group. The SDK draws the value; the game never sees it. */
export const looksWidgetSchema = z.looseObject({
  kind: z.literal('looks'),
  kinds: z
    .array(
      z.looseObject({
        id: lookKindIdSchema,
        label,
        group: lookGroupSchema,
        /** Pack assets drawn as this kind, for figures a pack helper makes. */
        assets: z.array(lockAssetIdSchema).min(1).max(100).optional(),
      }),
    )
    .min(1)
    .max(MAX_LOOKS)
    .refine((kinds) => new Set(kinds.map(({ id }) => id)).size === kinds.length, 'Kind IDs must be unique'),
});

/** A4 §6 widget vocabulary plus B7 §3 `count.semantics`. */
export const widgetSchema: z.ZodType<Widget> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    sliderWidgetSchema,
    toggleWidgetSchema,
    choiceWidgetSchema,
    z.looseObject({ kind: z.literal('color'), palette: z.array(z.string()).optional() }),
    z.looseObject({
      kind: z.literal('count'),
      min: z.number().int(),
      max: z.number().int(),
      semantics: z.enum(['param', 'instances']),
      prefab: z.string().min(1).max(200).optional(),
    }),
    z.looseObject({ kind: z.literal('text'), maxLength: z.number().int().positive() }),
    assetWidgetSchema,
    z.looseObject({ kind: z.literal('place'), prefab: z.string().min(1) }),
    looksWidgetSchema,
    z.looseObject({ kind: z.literal('path') }),
    z.looseObject({ kind: z.literal('tilemap'), tileset: z.string().min(1) }),
    z.looseObject({
      kind: z.literal('rule'),
      template: z.string().max(200),
      slots: z.record(z.string(), widgetSchema),
    }),
    z.looseObject({ kind: z.literal('custom'), renderer: z.literal('game-overlay'), id: z.string().min(1) }),
  ]),
);

/** Stable forever, dotted lowercase: `enemy.color`. */
export const CONTROL_ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/;

/** A4 §6 control, with B7 §3 scopes and without `aliases` (B7 §2 dropped NL synonyms). */
export const controlDeclSchema = z.looseObject({
  id: z.string().max(64).regex(CONTROL_ID_PATTERN),
  label,
  icon: z.string().max(200).optional(),
  help: help.optional(),
  group: z.string().max(200).optional(),
  scope: z.union([z.enum(['global', 'instance', 'prefab']), z.looseObject({ selector: selectorSchema })]),
  /** JSON pointer into the design doc, relative to each target. */
  path: z.string().regex(/^(\/([^~/]|~[01])*)+$/),
  widget: widgetSchema,
  default: z.unknown(),
  tier: z.enum(['basic', 'advanced']).optional(),
});
export type ControlDecl = z.infer<typeof controlDeclSchema>;

/** A game-declared editor action runs transiently and never enters its design document. */
export const editorActionSchema = z.looseObject({
  id: z.string().max(64).regex(CONTROL_ID_PATTERN),
  label,
  group: z.string().max(200).optional(),
});
export type EditorAction = z.infer<typeof editorActionSchema>;

/** A transient arena layout. `data` belongs to the game and is never interpreted by the host. */
export const arenaEnemySchema = z.looseObject({
  id: z.string().min(1).max(64),
  label,
  data: z.unknown().optional(),
});
export const arenaPlacementSchema = z.looseObject({
  id: z.string().min(1).max(64),
  enemy: z.string().min(1).max(64),
  /** The approved asset to show when the card came from the catalogue; `enemy` is then the subcategory it came from. */
  asset: lockAssetIdSchema.optional(),
  position: z.tuple([z.number().finite(), z.number().finite(), z.number().finite()]),
  /** Degrees, as in `Pose`. Only for an `enemy` whose `gizmos` in the manifest have `rotateYaw`. */
  rotationY: z.number().finite().optional(),
  data: z.unknown().optional(),
});
export type ArenaPlacement = z.infer<typeof arenaPlacementSchema>;
export type ArenaUpdate = { phase: 'edit' | 'play' | 'reset' | 'close'; layout: ArenaPlacement[] };

/** The placed things to answer for with `editor.screen`. Each list replaces the last; an empty one stops. */
export const screenTrackSchema = z.looseObject({ ids: z.array(z.string().min(1).max(200)).max(500) });
/** Where the tracked things that moved are now, as 0..1 of the frame. One message holds them all (#3015). */
export const screenReportSchema = z.looseObject({
  things: z.array(
    z.union([
      z.looseObject({ id: z.string(), x: z.number(), y: z.number() }),
      z.looseObject({ id: z.string(), offscreen: z.literal(true) }),
    ]),
  ),
});

export const editorPanelSchema = z.looseObject({
  id: z.enum(['map', 'arena', 'visuals', 'characters', 'tuning', 'audio']),
  controls: z.array(z.string().regex(CONTROL_ID_PATTERN)).max(100),
  arena: z
    .object({
      enemies: z
        .array(arenaEnemySchema)
        .min(1)
        .max(100)
        .refine(
          (enemies) => new Set(enemies.map((enemy) => enemy.id)).size === enemies.length,
          'Enemy IDs must be unique',
        ),
    })
    .optional(),
  actions: z.array(editorActionSchema).max(100).optional(),
});

export const gamePaletteSchema = z.looseObject({
  categories: z.array(z.looseObject({ id: z.string().min(1), label, kind: z.enum(['items', 'tools', 'panel']) })),
  items: z.array(
    z.looseObject({
      prefab: z.string().min(1),
      label,
      thumbnail: z.string().optional(),
      /** Short creator-facing descriptor, such as "easy" or "tough". */
      tag: z.string().min(1).max(32).optional(),
      aiGenerated: z.boolean().optional(),
      madeByGameMaker: z.boolean().optional(),
      hint: help.optional(),
      category: z.string().min(1),
    }),
  ),
});
