import { z } from 'zod';

import { vec3Schema, type Vec3 } from './input.js';
import {
  SceneDocSchema,
  SceneFieldsSchema,
  SceneRefSchema,
  type SceneDoc,
  type SceneFields,
  type ScenePoint,
  type SceneRef,
} from './scene.js';

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const across = ({ x, y }: { x: Vec3; y: Vec3 }) => {
  const [xx, xy, yy] = [dot(x, x), dot(x, y), dot(y, y)];
  return { xx, xy, yy, area: xx * yy - xy * xy };
};

/** Middle of cell 0,0 in the game's world, and the steps to the next cell in x and in y. A turned place turns these. */
export type SceneGround = { origin: Vec3; x: Vec3; y: Vec3 };
export const sceneGroundSchema: z.ZodType<SceneGround> = z
  .looseObject({ origin: vec3Schema, x: vec3Schema, y: vec3Schema })
  .refine((ground) => across(ground).area > 0, 'The steps in x and y need two directions');

/** The place the player stands in, as a scene, and where it lies in the running game. */
export type SceneHere = {
  /** Names this place until the run ends. The same place has the same key after Play. */
  key: string;
  /** What can be changed. `doc.scene` is the saved scene this place came from, or any valid id when there is none. */
  doc: SceneDoc;
  /** The saved scene it came from. Without one, the editor makes a new scene at the first change. */
  from?: SceneRef | undefined;
  /** Values for a new scene, by the ids of the fields the game declares. The editor saves them with it. */
  fields?: SceneFields | undefined;
  ground: SceneGround;
  /** Cells where nothing may be put: what stands there is not part of the scene. At most 256. */
  taken?: readonly ScenePoint[] | undefined;
};
export const sceneHereSchema: z.ZodType<SceneHere> = z.looseObject({
  key: z.string().min(1).max(200),
  doc: SceneDocSchema,
  from: SceneRefSchema.optional(),
  fields: SceneFieldsSchema.optional(),
  ground: sceneGroundSchema,
  taken: z
    .array(z.looseObject({ x: z.number().int(), y: z.number().int() }))
    .max(256)
    .optional(),
});

/** The cell a point of the game's world lies in. Height over the ground does not count. */
export function cellOf({ origin, x, y }: SceneGround, point: Vec3): ScenePoint {
  const from: Vec3 = [point[0] - origin[0], point[1] - origin[1], point[2] - origin[2]];
  const { xx, xy, yy, area } = across({ x, y });
  const [alongX, alongY] = [dot(from, x), dot(from, y)];
  const whole = (share: number) => Math.round(share / area) + 0;
  return { x: whole(alongX * yy - alongY * xy), y: whole(alongY * xx - alongX * xy) };
}

/** The middle of a cell in the game's world. */
export const pointOf = ({ origin, x, y }: SceneGround, at: ScenePoint): Vec3 => [
  origin[0] + at.x * x[0] + at.y * y[0],
  origin[1] + at.x * x[1] + at.y * y[1],
  origin[2] + at.x * x[2] + at.y * y[2],
];
