import { Document, NodeIO, type Accessor } from '@gltf-transform/core';
import type { ResolvedCard } from '@ogm/asset-cards';

import { imageStandIn } from './image-stand-in.js';

type Triple = [number, number, number];
type Bounds = { min: number[]; max: number[] };

/** Corners of each face of a box, counter-clockwise from outside, as 0 (min) or 1 (max) on each axis. */
const FACES: Triple[][] = [
  [
    [0, 0, 1],
    [1, 0, 1],
    [1, 1, 1],
    [0, 1, 1],
  ],
  [
    [1, 0, 0],
    [0, 0, 0],
    [0, 1, 0],
    [1, 1, 0],
  ],
  [
    [1, 0, 1],
    [1, 0, 0],
    [1, 1, 0],
    [1, 1, 1],
  ],
  [
    [0, 0, 0],
    [0, 0, 1],
    [0, 1, 1],
    [0, 1, 0],
  ],
  [
    [0, 1, 1],
    [1, 1, 1],
    [1, 1, 0],
    [0, 1, 0],
  ],
  [
    [0, 0, 0],
    [1, 0, 0],
    [1, 0, 1],
    [0, 0, 1],
  ],
];
const NORMALS: Triple[] = [
  [0, 0, 1],
  [0, 0, -1],
  [1, 0, 0],
  [-1, 0, 0],
  [0, 1, 0],
  [0, -1, 0],
];
const CORNERS = [
  [0, 1],
  [1, 1],
  [1, 0],
  [0, 0],
];

/** Where a slot of a body is in its box: the card names the joint, not its place. A model looks along +Z. */
function placeOf(slot: string, { min, max }: Bounds): Triple {
  const at = (axis: number, share: number) => min[axis]! + (max[axis]! - min[axis]!) * share;
  const [x, y] = {
    'hand-right': [0, 0.5],
    'hand-left': [1, 0.5],
    head: [0.5, 1],
    root: [0.5, 0],
    hip: [0.5, 0.45],
    back: [0.5, 0.7],
  }[slot] ?? [0.5, 0.5];
  return [at(0, x!), at(1, y!), at(2, slot === 'back' ? 0 : 0.5)];
}

/**
 * A box with the measured size and place of a model that stays at the studio, with its preview on each side and the
 * joints and clips that games ask for by name. Without a measured size there is none.
 */
export async function modelStandIn(
  { geometry, rig }: Pick<ResolvedCard, 'geometry' | 'rig'>,
  preview: Buffer | undefined,
): Promise<Buffer | undefined> {
  const bounds = geometry?.bounds_m;
  if (!bounds) return undefined;
  const document = new Document();
  const buffer = document.createBuffer();
  const data = (
    type: Parameters<Accessor['setType']>[0],
    array: Float32Array<ArrayBuffer> | Uint16Array<ArrayBuffer>,
  ) => document.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const numbers = (values: number[][]) => new Float32Array(values.flat());
  const corners = FACES.flat();
  const position = corners.map((corner) => corner.map((end, axis) => (end ? bounds.max : bounds.min)[axis]!));
  const image = await imageStandIn({ width: 256, height: 256 }, preview, { path: '' });
  const texture = document.createTexture('stand-in').setImage(image!).setMimeType('image/png');
  const material = document.createMaterial('stand-in').setBaseColorTexture(texture).setRoughnessFactor(1);
  const primitive = document
    .createPrimitive()
    .setMaterial(material.setMetallicFactor(0))
    .setIndices(data('SCALAR', new Uint16Array(FACES.flatMap((_, at) => [0, 1, 2, 0, 2, 3].map((i) => at * 4 + i)))))
    .setAttribute('POSITION', data('VEC3', numbers(position)))
    .setAttribute('NORMAL', data('VEC3', numbers(corners.map((_, at) => NORMALS[Math.floor(at / 4)]!))))
    .setAttribute('TEXCOORD_0', data('VEC2', numbers(corners.map((_, at) => CORNERS[at % 4]!))));
  const body = document.createNode('stand-in').setMesh(document.createMesh('stand-in').addPrimitive(primitive));
  const scene = document.createScene('Scene').addChild(body);

  if (rig) {
    /* All skin weight is on the first joint; the others only have to be found, so the build must not prune them. */
    const root = document.createNode(rig.attach_points?.find(({ slot }) => slot === 'root')?.joint ?? 'root');
    const joints = new Map([[root.getName(), root]]);
    const places = [[0, 0, 0] as Triple];
    for (const { slot, joint } of rig.attach_points ?? []) {
      if (joints.has(joint)) continue;
      const place = placeOf(slot, bounds);
      const node = document.createNode(joint).setTranslation(place);
      joints.set(joint, node);
      places.push(place);
      root.addChild(node);
    }
    const inverse = places.flatMap(([x, y, z]) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -x, -y, -z, 1]);
    const skin = document.createSkin('stand-in').setInverseBindMatrices(data('MAT4', new Float32Array(inverse)));
    for (const node of joints.values()) skin.addJoint(node);
    primitive
      .setAttribute('JOINTS_0', data('VEC4', new Uint16Array(corners.length * 4)))
      .setAttribute('WEIGHTS_0', data('VEC4', numbers(corners.map(() => [1, 0, 0, 0]))));
    body.setSkin(skin.setSkeleton(root));
    scene.addChild(root);
    for (const { name, duration_s: seconds } of rig.clips ?? []) {
      /* A small bob, so that a clip that plays can be told from one that does not. */
      const sampler = document
        .createAnimationSampler()
        .setInput(data('SCALAR', new Float32Array([0, seconds / 2, seconds])))
        .setOutput(data('VEC3', new Float32Array([1, 1, 1, 1, 1.05, 1, 1, 1, 1])));
      const channel = document.createAnimationChannel().setTargetNode(root).setTargetPath('scale').setSampler(sampler);
      document.createAnimation(name).addSampler(sampler).addChannel(channel);
    }
  }
  return Buffer.from(await new NodeIO().writeBinary(document));
}
