/** Stand-ins for the boards' own models and sounds, which are not in the repository: the board's still, on a plane. */

/** What a preview's camera sees (`AnimationStage`): its field of view, and how it stands off a cube of size 1. */
export interface View {
  width: number;
  height: number;
  /** The camera's place, and the height it looks at. */
  camera: [y: number, z: number];
  target: number;
}
const TANGENT = Math.tan((35 / 2) * (Math.PI / 180));
/** Bounds of 1 high, and small enough in the other two that only the height sets the camera's distance. */
const BOUNDS = [0.85, 1, 1.58];
const DISTANCE = 1 / (2 * TANGENT);
/** `ModelPreview`: framing 2.1, target 0.2 below the middle, camera 0.5 above that. */
export const MODEL_VIEW: View = { width: 362, height: 420, camera: [0.3, DISTANCE * 2.1], target: -0.2 };
/** `AnimationPreview`: framing 1.3, camera 0.7 above the middle. */
export const ANIMATION_VIEW: View = { width: 362, height: 330, camera: [0.7, DISTANCE * 1.3], target: 0 };

type Box = { left: number; top: number; right: number; bottom: number };

/** The corner (px) of the stage as a point `away` from the camera, turned back by the turntable's `angle`. */
function place(view: View, x: number, y: number, away: number, angle: number): number[] {
  const reach = (away * TANGENT) / (view.height / 2);
  const side = (x - view.width / 2) * reach;
  const up = (view.height / 2 - y) * reach;
  const length = Math.hypot(view.target - view.camera[0], view.camera[1]);
  const [sin, cos] = [(view.target - view.camera[0]) / length, view.camera[1] / length];
  const height = view.camera[0] + away * sin + up * cos;
  const depth = view.camera[1] - away * cos + up * sin;
  return [side * Math.cos(angle) - depth * Math.sin(angle), height, side * Math.sin(angle) + depth * Math.cos(angle)];
}

/**
 * A model that shows `uv` of the picture at `box` (px) of the stage, as its board does. The picture is the resource
 * `picture`. With clips, the plane is a point until a clip plays: the camera is set before that, by the bounds alone.
 * The clips come in groups, and the ones of a second group show the resource `picture-2` instead.
 */
export function pictureModel(
  view: View,
  box: Box,
  uv: Box,
  away: number,
  angle = 0,
  clips: string[][] = [],
): Uint8Array {
  const pictures = clips.length ? clips : [[]];
  const half = BOUNDS.map((size) => size / 2);
  const corners = [
    [box.left, box.bottom, uv.left, uv.bottom],
    [box.right, box.bottom, uv.right, uv.bottom],
    [box.right, box.top, uv.right, uv.top],
    [box.left, box.top, uv.left, uv.top],
  ] as const;
  const points = corners.map(([x, y]) => place(view, x, y, away, angle));
  if (!clips.length && points.some((point) => point.some((value, axis) => Math.abs(value) > half[axis]!)))
    throw new Error('The picture is outside the bounds that set the camera');
  const order = [0, 1, 2, 0, 2, 3];
  const numbers = new Float32Array([
    ...order.flatMap((at) => points[at]!),
    ...order.flatMap((at) => corners[at]!.slice(2)),
    ...half.map((value) => -value),
    ...half,
    ...half,
    ...[0, 1],
    ...[1, 1, 1, 1, 1, 1],
  ]);
  const views = [18, 12, 9, 2, 6].map((count) => count * 4);
  const accessor = (bufferView: number, count: number, type: string, extent: object = {}) => ({
    bufferView,
    componentType: 5126,
    count,
    type,
    ...extent,
  });
  const extent = {
    min: [0, 1, 2].map((axis) => Math.min(...points.map((point) => point[axis]!))),
    max: [0, 1, 2].map((axis) => Math.max(...points.map((point) => point[axis]!))),
  };
  const scene = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_materials_unlit'],
    scene: 0,
    scenes: [{ nodes: [...pictures.keys(), pictures.length] }],
    nodes: [
      ...pictures.map((_, at) => ({ mesh: at, name: 'picture', ...(clips.length && { scale: [1e-4, 1e-4, 1e-4] }) })),
      { mesh: pictures.length },
    ],
    meshes: [
      ...pictures.map((_, at) => ({ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: at }] })),
      { primitives: [{ attributes: { POSITION: 2 }, material: 0 }] },
    ],
    materials: pictures.map((_, at) => ({
      pbrMetallicRoughness: { baseColorTexture: { index: at } },
      alphaMode: 'BLEND',
      doubleSided: true,
      extensions: { KHR_materials_unlit: {} },
    })),
    textures: pictures.map((_, at) => ({ source: at, sampler: 0 })),
    samplers: [{ magFilter: 9729, minFilter: 9729, wrapS: 33071, wrapT: 33071 }],
    images: pictures.map((_, at) => ({ uri: at ? `picture-${at + 1}` : 'picture' })),
    accessors: [
      accessor(0, 6, 'VEC3', extent),
      accessor(1, 6, 'VEC2'),
      accessor(2, 3, 'VEC3', { min: half.map((value) => -value), max: half }),
      accessor(3, 2, 'SCALAR', { min: [0], max: [1] }),
      accessor(4, 2, 'VEC3'),
    ],
    bufferViews: views.map((byteLength, index) => ({
      buffer: 0,
      byteOffset: views.slice(0, index).reduce((sum, size) => sum + size, 0),
      byteLength,
    })),
    buffers: [{ byteLength: numbers.byteLength }],
    ...(clips.length && {
      animations: clips.flatMap((names, node) =>
        names.map((name) => ({
          name,
          samplers: [{ input: 3, output: 4 }],
          channels: [{ sampler: 0, target: { node, path: 'scale' } }],
        })),
      ),
    }),
  };
  const text = JSON.stringify(scene);
  const json = Buffer.from(text.padEnd(Math.ceil(text.length / 4) * 4));
  const word = (...values: number[]) => Buffer.from(new Uint32Array(values).buffer);
  return Buffer.concat([
    word(0x46546c67, 2, 28 + json.length + numbers.byteLength, json.length, 0x4e4f534a),
    json,
    word(numbers.byteLength, 0x004e4942),
    Buffer.from(numbers.buffer),
  ]);
}

/** A sound of so many seconds whose waveform has these bars (per cent), each a swell that peaks in its middle. */
export function barSound(seconds: number, bars: readonly number[]): Uint8Array {
  const rate = 8000;
  const count = seconds * rate;
  const sound = Buffer.alloc(44 + count * 2);
  sound.write('RIFF', 0);
  sound.writeUInt32LE(36 + count * 2, 4);
  sound.write('WAVEfmt ', 8);
  sound.writeUInt32LE(16, 16);
  sound.writeUInt16LE(1, 20);
  sound.writeUInt16LE(1, 22);
  sound.writeUInt32LE(rate, 24);
  sound.writeUInt32LE(rate * 2, 28);
  sound.writeUInt16LE(2, 32);
  sound.writeUInt16LE(16, 34);
  sound.write('data', 36);
  sound.writeUInt32LE(count * 2, 40);
  for (let index = 0; index < count; index++) {
    const at = (index * bars.length) / count;
    const swell = 1 - Math.abs((at % 1) * 2 - 1);
    sound.writeInt16LE(Math.round((bars[Math.floor(at)]! / 100) * swell * 32767), 44 + index * 2);
  }
  return sound;
}
