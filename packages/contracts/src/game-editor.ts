import { z } from 'zod';

import { lockAssetIdSchema } from './assets.js';
import { lookGroupSchema, lookKindIdSchema, MAX_LOOKS, type LookKind } from './looks.js';
import { manifestLabelSchema as label } from './game-manifest-fields.js';
import { thingSchema } from './thing.js';

export * from './editor-line.js';

const help = z.string().max(200);

export const selectorSchema = z.looseObject({
  tag: z.string().optional(),
  prefab: z.string().optional(),
  ids: z.array(z.string()).optional(),
  where: z.record(z.string(), z.unknown()).optional(),
});
export type Selector = z.infer<typeof selectorSchema>;

type Options = { value: string; label: string; icon?: string }[];
type SliderWidget = { kind: 'slider'; min: number; max: number; step?: number; unit?: string };
type ColumnWidget =
  SliderWidget | { kind: 'toggle' } | { kind: 'choice'; options: Options } | { kind: 'text'; maxLength: number };
export type TableColumn = { key: string; label: string; widget: ColumnWidget; share?: true };

export type Widget =
  | SliderWidget
  | { kind: 'toggle' }
  | { kind: 'choice'; options: Options }
  | { kind: 'choices'; options: Options }
  | { kind: 'range'; min: number; max: number; step?: number; unit?: string }
  | { kind: 'table'; columns: TableColumn[]; rowLabel: string }
  | {
      kind: 'curve';
      min: number;
      max: number;
      step?: number;
      unit?: string;
      shape?: 'rising' | 'falling';
      length: number | { control: string };
      axis?: string;
      first?: number;
    }
  | { kind: 'lines'; maxLength: number }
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
  | { kind: 'hd2d' }
  /** The host's own (`CONTROLLER_CONTROL`), so no game can declare it. */
  | { kind: 'controller' }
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

const textWidgetSchema = z.looseObject({ kind: z.literal('text'), maxLength: z.number().int().positive() });

/** Stable forever, dotted lowercase: `enemy.color`. */
export const CONTROL_ID_PATTERN = /^[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+$/;
export const controlIdSchema = z.string().max(64).regex(CONTROL_ID_PATTERN);

/** A fixed list of rows, such as the rivals of a game. A key of a row that is no column is kept as it is. */
const tableWidgetSchema = z.looseObject({
  kind: z.literal('table'),
  columns: z
    .array(
      z.looseObject({
        key: z.string().min(1).max(64),
        label,
        widget: z.discriminatedUnion('kind', [
          sliderWidgetSchema,
          toggleWidgetSchema,
          choiceWidgetSchema,
          textWidgetSchema,
        ]),
        /** The column's sliders are weights, shown as parts of the whole. Their total may not be 0. */
        share: z.literal(true).optional(),
      }),
    )
    .min(1)
    .max(8)
    .refine((columns) => new Set(columns.map(({ key }) => key)).size === columns.length, 'Keys must be unique'),
  /** The key in each row that names it. It is shown and can't be edited. */
  rowLabel: z.string().min(1).max(64),
});

/** One number for each level, floor or step. */
const curveWidgetSchema = sliderWidgetSchema.extend({
  kind: z.literal('curve'),
  /** Equal neighbours are allowed. */
  shape: z.enum(['rising', 'falling']).optional(),
  /** How many values, or the `count` or `slider` control that says so. */
  length: z.union([z.number().int().positive(), z.looseObject({ control: controlIdSchema })]),
  /** What one value belongs to, such as "Level". */
  axis: label.optional(),
  /** What the first value is called; 1 without it. */
  first: z.number().int().optional(),
});

/** A4 §6 widget vocabulary plus B7 §3 `count.semantics`. */
export const widgetSchema: z.ZodType<Widget> = z.lazy(() =>
  z.discriminatedUnion('kind', [
    sliderWidgetSchema,
    toggleWidgetSchema,
    choiceWidgetSchema,
    /** Any of the options. The value lists the picked ones. */
    choiceWidgetSchema.extend({ kind: z.literal('choices') }),
    /** Two ends, low first. */
    sliderWidgetSchema.extend({ kind: z.literal('range') }),
    tableWidgetSchema,
    curveWidgetSchema,
    /** The texts a person changed, by the game's own id for the line. One control per game. */
    z.looseObject({ kind: z.literal('lines'), maxLength: z.number().int().positive() }),
    z.looseObject({ kind: z.literal('color'), palette: z.array(z.string()).optional() }),
    z.looseObject({
      kind: z.literal('count'),
      min: z.number().int(),
      max: z.number().int(),
      semantics: z.enum(['param', 'instances']),
      prefab: z.string().min(1).max(200).optional(),
    }),
    textWidgetSchema,
    assetWidgetSchema,
    z.looseObject({ kind: z.literal('place'), prefab: z.string().min(1) }),
    looksWidgetSchema,
    /** The light of the game's 2D scenes, by the id each gives `createHd2d`. One control per game; the SDK draws it. */
    z.looseObject({ kind: z.literal('hd2d') }),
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

/**
 * One value a person can change: a saved setting, a property of a placed thing or a test switch. Where it is declared
 * says how long it lives: `controls` are saved in the game, `editor.test` lasts for one test.
 */
export const valueDeclSchema = z.looseObject({
  label,
  icon: z.string().max(200).optional(),
  help: help.optional(),
  group: z.string().max(200).optional(),
  tier: z.enum(['basic', 'advanced']).optional(),
  /** When a change shows: at once (the default), from the next floor or round on, or after starting over. */
  applies: z.enum(['live', 'next', 'restart']).optional(),
  /** This value's own word for `next`, where it differs from the manifest's `editor.next`. */
  next: label.optional(),
  widget: widgetSchema,
  default: z.unknown(),
});
export type ValueDecl = z.infer<typeof valueDeclSchema>;

/** A4 §6 control, with B7 §3 scopes and without `aliases` (B7 §2 dropped NL synonyms). */
export const controlDeclSchema = valueDeclSchema.extend({
  id: controlIdSchema,
  scope: z.union([z.enum(['global', 'instance', 'prefab']), z.looseObject({ selector: selectorSchema })]),
  /** JSON pointer into the design doc, relative to each target. */
  path: z.string().regex(/^(\/([^~/]|~[01])*)+$/),
  /** This value plus `by` stays at or below that control's. Moving one past the other moves both. */
  below: z.looseObject({ control: controlIdSchema, by: z.number().finite().nonnegative().optional() }).optional(),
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
  /** The wave it comes in; 1 without it. */
  wave: z.number().int().min(1).max(20).optional(),
  /** Its name, tags, group, lock and size. Use `thingOf` and `withThing`. */
  thing: thingSchema.optional(),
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

const playedPick = z.looseObject({
  /** The control that holds the pick, and the pick itself. */
  control: z.string().min(1).max(200),
  pick: z.string().min(1).max(200),
  /** The build has no file for it yet. */
  missing: z.boolean().optional(),
});
/** What a build plays in the places that the creator picks sounds for (`editor.playing`). */
export const nowPlayingSchema = z.looseObject({
  /** The music now, with the gain and the loop in seconds that the game gives it. `null`: none of a known place. */
  music: playedPick
    .extend({
      vol: z.number().nonnegative().optional(),
      loop: z.tuple([z.number().nonnegative(), z.number().positive()]).optional(),
    })
    .nullable(),
  /** The effects since the last message. */
  effects: z.array(playedPick).max(32).optional(),
});
export type NowPlaying = z.infer<typeof nowPlayingSchema>;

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

/**
 * The editor's view of a game, always whole: a point of the frame at `screen` (0..1) is drawn at
 * `0.5 + (screen - 0.5) * zoom + pan`. `{ pan: [0, 0], zoom: 1 }` is home, the game's own view.
 */
export type EditorView = { readonly pan: readonly [x: number, y: number]; readonly zoom: number };
/** In frames. Far past any level at the strongest zoom, and still safe to calculate with. */
const panShare = z.number().min(-10_000).max(10_000);
export const editorViewSchema = z.looseObject({
  pan: z.tuple([panShare, panShare]),
  zoom: z.number().min(0.25).max(4),
});
