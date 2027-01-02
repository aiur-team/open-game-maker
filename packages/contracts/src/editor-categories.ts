import { z } from 'zod';

import { lockAssetIdSchema } from './assets.js';
import {
  assetWidgetSchema,
  choiceWidgetSchema,
  controlIdSchema,
  editorActionSchema,
  sliderWidgetSchema,
  toggleWidgetSchema,
  valueDeclSchema,
} from './game-editor.js';
import { manifestLabelSchema as label, scenarioNameSchema } from './game-manifest-fields.js';

/*
 * The editor a game asks for (#3012). The game declares it and the host draws it; no game draws editor chrome.
 *
 * A category is a tile, its subcategories are the chips under it and its settings are the gear, always the last chip.
 * A value the design document saves is a declared `control`, named here by id, so its label, range, default and path
 * exist once. Sound slots are controls too: an `asset` control for music or sfx, whose `group` or label says where it
 * plays and whose `list` makes it a pool. A `field` is a value the design document does not hold: it travels with a
 * placed thing, a map scene or an enemy under test.
 */

/** The line art of the approved Editor v2 boards. A new name needs an approved drawing. */
export const EDITOR_ICONS = [
  'swords-crossed',
  'map-folded',
  'music-note',
  'sun',
  'route',
  'dice',
  'sliders',
  'monster',
  'flask',
  'bricks',
  'spikes',
] as const;
export type EditorIcon = (typeof EDITOR_ICONS)[number];
const icon = z.enum(EDITOR_ICONS);

const id = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/);
const isUnique = (ids: readonly string[]) => new Set(ids).size === ids.length;

function listOf<T extends z.ZodType<{ id: string }>>(entry: T, max: number) {
  return z
    .array(entry)
    .min(1)
    .max(max)
    .refine((entries) => isUnique(entries.map((candidate) => candidate.id)), 'IDs must be unique');
}

const field = { id, label };
/** The kind fixes the value: toggle a boolean, choice one option, tags any options, slider a number, range two ends. */
export const editorFieldSchema = z.discriminatedUnion('kind', [
  toggleWidgetSchema.extend({ ...field, default: z.boolean() }),
  choiceWidgetSchema.extend({ ...field, default: z.string() }),
  choiceWidgetSchema.extend({ ...field, kind: z.literal('tags'), default: z.array(z.string()) }),
  sliderWidgetSchema.extend({ ...field, default: z.number() }),
  sliderWidgetSchema.extend({ ...field, kind: z.literal('range'), default: z.tuple([z.number(), z.number()]) }),
  /** A catalogue pick, such as a monster's attack animation. Until the creator picks one the game plays its own. */
  assetWidgetSchema.extend(field),
]);
export type EditorField = z.infer<typeof editorFieldSchema>;
const fields = listOf(editorFieldSchema, 20).optional();

/** A picture the build ships, by its path in the build. */
const buildPicture = z.string().regex(/^media\/[a-zA-Z0-9_/-]+\.(png|jpe?g|webp)$/);

/** A card the game declares because it is the game's own thing to spawn, paint or test. */
export const editorItemSchema = z.looseObject({
  id,
  label,
  /**
   * The catalogue card that pictures it and lends its idle clip. A file the game made itself has the card of what it was
   * made from. Without one the card shows the subcategory's icon.
   */
  asset: lockAssetIdSchema.optional(),
  /**
   * How it looks in the game, where that is not how the asset looks: a monster the game recolours, arms or scales.
   * It is shown instead of the asset's picture, on the card and in hand, so it has nothing behind it.
   */
  thumbnail: buildPicture.optional(),
  /**
   * How a map draws it while it has no asset: a block of this colour, this many cells high, or flat on the ground with
   * 0. Without this it is a grey block with its name on it.
   */
  block: z.looseObject({ color: z.string().regex(/^#[0-9a-f]{6}$/i), height: z.number().min(0).max(4) }).optional(),
  /** Whether the game walks over it, like a rug: strewing does not count it as solid, and strews nothing on it. */
  walk: z.boolean().optional(),
  /** The game's own values, handed back unread. A field with the same id starts from the value here. */
  data: z.record(z.string(), z.unknown()).optional(),
});
export type EditorItem = z.infer<typeof editorItemSchema>;

/** Values to set together, in one step. */
const presetSchema = z.looseObject({
  id,
  label,
  /** By control id. */
  values: z.record(controlIdSchema, z.unknown()),
  picture: buildPicture.optional(),
  /** Only on a `look` chip: laid over the scene's HD-2D document. */
  hd2d: z.unknown().optional(),
});
export type EditorPreset = z.infer<typeof presetSchema>;

/** One slider that moves several. It has no value of its own. */
const dialSchema = z.looseObject({
  id,
  label,
  targets: z
    .array(z.looseObject({ control: controlIdSchema, from: z.number().finite(), to: z.number().finite() }))
    .min(2)
    .max(8),
});
export type EditorDial = z.infer<typeof dialSchema>;

const controlSet = {
  /** Ids of the game's declared `controls`, in the order they are drawn. */
  controls: z.array(controlIdSchema).max(100).refine(isUnique, 'IDs must be unique'),
  /** Buttons the game runs, such as "New run". */
  actions: listOf(editorActionSchema, 100).optional(),
  presets: listOf(presetSchema, 40).optional(),
  dials: listOf(dialSchema, 12).optional(),
};

/** `icon` is for the collapsed panel's strip and for cards without a picture; without one the category's is used. */
const chip = { id, label, icon: icon.optional() };

/**
 * What a drop from a chip means in this game: a thing that stays at its spot always, one that starts there once, one
 * that joins what may appear in such a room, or one for this test only. The game does what it says; no screen shows it.
 */
const dropSchema = z.enum(['always', 'once', 'room', 'test']);

/** Cards to put on the category's canvas: the game's own items, then the approved assets the catalogue query finds. */
const assetsSchema = z
  .looseObject({
    ...chip,
    kind: z.literal('assets'),
    items: listOf(editorItemSchema, 100).optional(),
    /** Scopes the asset browser within the game's approved assets. Only with it does the left bar have the catalogue. */
    catalogue: z
      .looseObject({
        path: z
          .array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,99}$/))
          .max(4)
          .optional(),
        packs: z.array(z.string().min(1).max(500)).max(50).optional(),
      })
      .optional(),
    /** Adds the brush, which paints the picked card. */
    brush: z.boolean().optional(),
    drop: dropSchema.optional(),
    /**
     * Adds a slider that strews this chip's own items over the open map scene, from bare to full. They stand on the items
     * named in `on`, which are none of them themselves. The label is the game's, such as "Dressing".
     */
    scatter: z.looseObject({ label, on: z.array(id).min(1).max(20) }).optional(),
    /** The smallest and largest factor a thing from here can be sized to. Without it there is no size handle. */
    size: z
      .tuple([z.number().positive(), z.number().positive()])
      .refine(([min, max]) => min < max, 'The smallest size comes first')
      .optional(),
    /** The properties of a thing placed from here. The host adds its position. */
    fields,
  })
  .refine((entry) => entry.items || entry.catalogue, 'Assets need items or a catalogue query');

const groupSchema = z.looseObject({ ...chip, kind: z.literal('group'), subcategories: listOf(assetsSchema, 12) });

/**
 * Drawings a new scene can start from, made of the category's own items. A row is a line of cells and a character one of
 * `tiles`; '.' is an empty cell. What they show is the game's: rooms, a street corner, a bend of a track.
 */
const startsSchema = z.looseObject({
  /** The item each character lays down, by its id. */
  tiles: z.record(z.string().regex(/^[^.\s]$/u), id),
  /** What the new scene's fields start with. */
  fields: z.record(z.string(), z.unknown()).optional(),
  shapes: listOf(z.looseObject({ id, label, rows: z.array(z.string().min(1)).min(1) }), 24),
});
export type EditorStarts = z.infer<typeof startsSchema>;

/** The creator's map scenes. Their names, drafts, history and Try it are the host's. */
const scenesSchema = z.looseObject({
  ...chip,
  kind: z.literal('scenes'),
  /** What the game calls its random pool, such as "Dungeon pool", and where the pool plays, such as "Floors 1–9". */
  pool: z.looseObject({ label, note: label.optional() }),
  /** Without them a new scene is empty. */
  starts: startsSchema.optional(),
  /**
   * Its scenes are levels seen from the side: the map has square cells, and up is up. A 2D game that says so reads the
   * scenes the editor makes, as every 3D game with scenes does, so its creator can start new ones.
   */
  view: z.literal('side').optional(),
  /** The settings of the open scene. The host adds its name and whether it is in the pool. */
  fields,
});

/** One card is picked, not placed. Test sends it to the running game with its field values; Reset restores them. */
const testSchema = z.looseObject({
  ...chip,
  kind: z.literal('test'),
  items: listOf(editorItemSchema, 100),
  fields,
});

const controlsSchema = z.looseObject({ ...chip, kind: z.literal('controls'), ...controlSet });

/** How the game looks: its light, camera and filters. */
const lookSchema = z.looseObject({ ...chip, kind: z.literal('look'), ...controlSet });

export const editorSubcategorySchema = z.discriminatedUnion('kind', [
  assetsSchema,
  groupSchema,
  scenesSchema,
  testSchema,
  controlsSchema,
  lookSchema,
]);
export type EditorSubcategory = z.infer<typeof editorSubcategorySchema>;

export const editorCategorySchema = z
  .looseObject({
    id,
    label,
    /** Drawn on the tile until the game has a screenshot. */
    icon,
    /** In-game picture for the tile. */
    screenshot: buildPicture.optional(),
    /**
     * Where its cards go: the arena's test layout, the open map scene, or the level the game is showing, whose cards
     * become entities in the game's design. Without one it places nothing.
     */
    canvas: z.enum(['arena', 'scene', 'level']).optional(),
    subcategories: listOf(editorSubcategorySchema, 12),
    settings: z.looseObject(controlSet).optional(),
  })
  .refine(
    (category) => category.canvas || editorSubcategories(category).every((entry) => entry.kind !== 'assets'),
    'Assets need a canvas',
  )
  .refine(
    (category) => isUnique(editorItems(category).map((item) => item.id)),
    'Item IDs must be unique in a category',
  );
export type EditorCategory = z.infer<typeof editorCategorySchema>;

/** One category needs no category nav; none leaves play and chat. */
export const editorCategoriesSchema = z
  .array(editorCategorySchema)
  .max(6)
  .refine((categories) => isUnique(categories.map((category) => category.id)), 'IDs must be unique');

/** A switch or number for one test. It never reaches the design document, and nothing is saved while it is on. */
const testValueSchema = valueDeclSchema.extend({
  /** Starts with `test.`. `test.safe`, `test.still` and `test.unseen` are toggles that start off. */
  id: controlIdSchema,
  applies: z.enum(['live', 'restart']).optional(),
});
export type TestValue = z.infer<typeof testValueSchema>;

/** What the editor needs to know of the whole game. New manifest data for the editor goes here. */
export const editorDeclSchema = z.looseObject({
  /** The game's word for when a value with `applies: 'next'` shows, such as "Next floor". */
  next: label.optional(),
  /** Global live controls, test values and actions kept at hand while playing. */
  play: z.array(controlIdSchema).max(7).refine(isUnique, 'IDs must be unique').optional(),
  /** Tags the game acts on. `items` limits one to these kinds of things. */
  tags: listOf(
    z.looseObject({ id, label, items: z.array(z.string().min(1).max(200)).min(1).max(100).optional() }),
    24,
  ).optional(),
  test: listOf(testValueSchema, 12).optional(),
  /** The arena plays `ArenaPlacement.wave`. */
  waves: z.literal(true).optional(),
  /** The scenarios worth showing to people, by name. */
  moments: z
    .array(z.looseObject({ scenario: scenarioNameSchema, label }))
    .min(1)
    .max(24)
    .optional(),
});
export type EditorDecl = z.infer<typeof editorDeclSchema>;

type Subcategories = { subcategories: readonly EditorSubcategory[] };

/** A category's subcategories with the grouped ones opened out. */
export function editorSubcategories(category: Subcategories): Exclude<EditorSubcategory, { kind: 'group' }>[] {
  return category.subcategories.flatMap((entry) => (entry.kind === 'group' ? entry.subcategories : [entry]));
}

/** Every item a category declares. A placed or tested item is named by its id. */
export function editorItems(category: Subcategories): EditorItem[] {
  return editorSubcategories(category).flatMap((entry) =>
    entry.kind === 'assets' || entry.kind === 'test' ? (entry.items ?? []) : [],
  );
}

/** Every list of controls and actions in a category, its settings last. */
export function editorControlSets(category: EditorCategory) {
  const sets = editorSubcategories(category).filter((entry) => entry.kind === 'controls' || entry.kind === 'look');
  return category.settings ? [...sets, category.settings] : sets;
}
