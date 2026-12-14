// node attach-textures.mjs <in.glb> <lods-textures.json> <textures-dir> <out.glb>
// The UE glTF exporter cannot bake the pack's materials headless (-nullrhi), so they arrive untextured. This attaches
// each material instance's own base colour, normal and emissive texture parameters (exported by
// ue/export_lods_textures.py) to the glTF material of the same name. Packed mask textures are left out: their channel
// layout differs per master material.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(process.env.NT_NODE_MODULES ?? import.meta.url);
const { NodeIO } = require('@gltf-transform/core');

const [input, table, texDir, output] = process.argv.slice(2);
const { materials } = JSON.parse(readFileSync(table, 'utf8'));
const roles = [
  ['baseColor', /base.?colou?r|albedo|diffuse|^colou?r|^bc$|^d$/i],
  ['normal', /normal|^n$/i],
  ['emissive', /emiss|glow/i],
];

const io = new NodeIO();
const doc = await io.read(input);
const cache = new Map();
const texture = (file) => {
  if (!cache.has(file)) {
    cache.set(file, doc.createTexture(file).setImage(readFileSync(join(texDir, file))).setMimeType('image/png').setURI(file));
  }
  return cache.get(file);
};
// Unbaked materials are written without names, in the order the exporter met them, which is the actor/component order
// export_lods_textures.py walks too (checked against the exporter's "Cannot bake material <name>" log order).
const names = Object.keys(materials);
const list = doc.getRoot().listMaterials();
if (list.length === names.length && list.every((m) => !m.getName())) list.forEach((m, i) => m.setName(names[i]));
let attached = 0;
for (const mat of list) {
  const params = materials[mat.getName()];
  if (!params) continue;
  for (const [role, re] of roles) {
    const hit = Object.entries(params).find(([k, v]) => k !== '_parent' && re.test(k) && v?.file);
    if (!hit) continue;
    const tex = texture(hit[1].file);
    if (role === 'baseColor') mat.setBaseColorTexture(tex);
    if (role === 'normal') mat.setNormalTexture(tex);
    if (role === 'emissive') mat.setEmissiveTexture(tex).setEmissiveFactor([1, 1, 1]);
    attached += 1;
  }
  mat.setRoughnessFactor(0.7).setMetallicFactor(0);
}
await io.write(output, doc);
console.log(JSON.stringify({ materials: doc.getRoot().listMaterials().length, attached, textures: cache.size }));
