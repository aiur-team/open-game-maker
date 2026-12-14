// node inspect.mjs <scene.glb>: one JSON line with the scene's drawn triangles (instances counted), mesh nodes,
// textures and an estimate of their GPU memory with mipmaps: RGBA8 (4 B/px) for PNG/JPEG/WebP, 1 B/px for KTX2
// (ETC1S transcodes to an 8 bpp block format such as ASTC 4x4, BC7 or ETC2 RGBA).
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(process.env.NT_NODE_MODULES ?? import.meta.url);
const { NodeIO, ImageUtils } = require('@gltf-transform/core');
const { ALL_EXTENSIONS } = require('@gltf-transform/extensions');
const { MeshoptDecoder } = require('meshoptimizer');

const file = process.argv[2];
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const doc = await io.read(file);
const root = doc.getRoot();

const primTris = (mesh) =>
  mesh.listPrimitives().reduce((n, p) => n + (p.getIndices()?.getCount() ?? p.getAttribute('POSITION').getCount()) / 3, 0);
let triangles = 0;
let meshNodes = 0;
for (const node of root.listNodes()) {
  const mesh = node.getMesh();
  if (!mesh) continue;
  const inst = node.getExtension('EXT_mesh_gpu_instancing');
  const count = inst ? inst.getAttribute('TRANSLATION')?.getCount() ?? 1 : 1;
  triangles += primTris(mesh) * count;
  meshNodes += count;
}
let px = 0;
let gpuBytes = 0;
for (const tex of root.listTextures()) {
  const size = ImageUtils.getSize(tex.getImage(), tex.getMimeType());
  if (!size) continue;
  const n = size[0] * size[1];
  px += n;
  gpuBytes += ((tex.getMimeType() === 'image/ktx2' ? 1 : 4) * n * 4) / 3;
}
console.log(
  JSON.stringify({
    file,
    fileMB: +(statSync(file).size / 1e6).toFixed(2),
    triangles: Math.round(triangles),
    meshNodes,
    meshes: root.listMeshes().length,
    materials: root.listMaterials().length,
    textures: root.listTextures().length,
    textureMpx: +(px / 1e6).toFixed(1),
    textureGpuMB: Math.round(gpuBytes / 1e6),
  }),
);
