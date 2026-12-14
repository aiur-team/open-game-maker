import {
  AnimationClip,
  Bone,
  BoxGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  MeshStandardMaterial,
  Quaternion,
  QuaternionKeyframeTrack,
  Skeleton,
  SkinnedMesh,
  Uint16BufferAttribute,
  Vector3,
  type BufferGeometry,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Procedural fixture: no pack assets or downloaded models. */
export function proceduralRig() {
  const root = new Group();
  const hips = new Bone();
  hips.name = 'Hips';
  hips.position.y = 0.95;
  const bone = (name: string, x: number, y: number, parent: Bone) => {
    const value = new Bone();
    value.name = name;
    value.position.set(x, y, 0);
    parent.add(value);
    return value;
  };
  const leftLeg = bone('LeftLeg', -0.22, -0.05, hips);
  const rightLeg = bone('RightLeg', 0.22, -0.05, hips);
  const leftArm = bone('LeftArm', -0.38, 0.43, hips);
  const rightArm = bone('RightArm', 0.38, 0.43, hips);
  const hand = bone('Hand', 0.2, -0.3, rightArm);
  root.add(hips);
  root.updateMatrixWorld(true);
  const bones = [hips, leftLeg, rightLeg, leftArm, rightArm, hand];
  const pieces: BufferGeometry[] = [];
  function box(size: [number, number, number], position: [number, number, number], shade: string, boneIndex: number) {
    const geometry = new BoxGeometry(...size);
    geometry.translate(...position);
    const rgb = new Color(shade);
    const count = geometry.getAttribute('position').count;
    const colors: number[] = [];
    const indices: number[] = [];
    const weights: number[] = [];
    for (let i = 0; i < count; i += 1) {
      colors.push(rgb.r, rgb.g, rgb.b);
      indices.push(boneIndex, 0, 0, 0);
      weights.push(1, 0, 0, 0);
    }
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    geometry.setAttribute('skinIndex', new Uint16BufferAttribute(indices, 4));
    geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
    pieces.push(geometry);
  }
  box([0.65, 0.65, 0.36], [0, 1.23, 0], '#a94f38', 0);
  box([0.42, 0.42, 0.4], [0, 1.75, 0], '#e2ad78', 0);
  box([0.26, 0.9, 0.27], [-0.22, 0.45, 0], '#3b5275', 1);
  box([0.26, 0.9, 0.27], [0.22, 0.45, 0], '#3b5275', 2);
  box([0.24, 0.72, 0.25], [-0.49, 1.06, 0], '#e2ad78', 3);
  box([0.24, 0.72, 0.25], [0.49, 1.06, 0], '#e2ad78', 4);
  const geometry = mergeGeometries(pieces);
  for (const piece of pieces) piece.dispose();
  const mesh = new SkinnedMesh(geometry, new MeshStandardMaterial({ vertexColors: true, roughness: 1 }));
  mesh.name = 'Body';
  root.add(mesh);
  mesh.bind(new Skeleton(bones));

  function rotation(name: string, values: readonly number[], axis = new Vector3(1, 0, 0)) {
    const data = values.flatMap((angle) => new Quaternion().setFromAxisAngle(axis, angle).toArray());
    return new QuaternionKeyframeTrack(`${name}.quaternion`, [0, 0.5, 1], data);
  }
  const clips = [
    new AnimationClip('walk', 1, [
      rotation('LeftLeg', [-0.45, 0.45, -0.45]),
      rotation('RightLeg', [0.45, -0.45, 0.45]),
      rotation('RightArm', [-0.25, 0.25, -0.25]),
    ]),
    new AnimationClip('run', 1, [
      rotation('LeftLeg', [-0.9, 0.9, -0.9]),
      rotation('RightLeg', [0.9, -0.9, 0.9]),
      rotation('RightArm', [-0.6, 0.6, -0.6]),
    ]),
    new AnimationClip('attack', 1, [rotation('RightArm', [0, -1.8, 0], new Vector3(0, 0, 1))]),
  ];
  return { scene: root, animations: clips };
}
