import { Vector4, type Material, type Mesh, type Object3D, type WebGLProgramParametersWithUniforms } from 'three';

import type { LookWho, RuntimeLooks } from './index.js';

export interface BindLookOptions {
  /** Names of parts that keep their own colours, with everything below them. */
  skip?: readonly string[];
  /** The figure's materials are already its own: recolour them as they are, so references to them stay good. */
  own?: boolean;
}

/** `ogmLook` is the colour, then how much of it is on. It is mixed in sRGB, where the recoloured sheets are too. */
const RECOLOUR = `
  if (ogmLook.a > 0.0) {
    vec3 ogmSource = sRGBTransferOETF(vec4(diffuseColor.rgb, 1.0)).rgb;
    float ogmLight = dot(ogmSource, vec3(0.3, 0.59, 0.11));
    vec3 ogmTint = ogmLight < 0.5 ? ogmLook.rgb * 2.0 * ogmLight : mix(ogmLook.rgb, vec3(1.0), 2.0 * ogmLight - 1.0);
    diffuseColor.rgb = sRGBTransferEOTF(vec4(mix(ogmSource, ogmTint, ogmLook.a), 1.0)).rgb;
  }`;
const AMOUNT = 0.9;

let warned = false;

interface Recoloured {
  /** The one uniform of this material: three keeps the first it compiled with. */
  look: { value: Vector4 };
  /** What the material was before, for a clone of a figure that is bound already. */
  before: Pick<Material, 'onBeforeCompile' | 'customProgramCacheKey'>;
  /** The binding that colours it now. */
  owner?: symbol;
}
const recoloured = new WeakMap<Material, Recoloured>();

function recolour(material: Material, before: Recoloured['before']): Recoloured {
  const look = { value: new Vector4() };
  /* The usual key is the text of the material's own hook, so that must be on it first. */
  material.onBeforeCompile = before.onBeforeCompile;
  const cacheKey = before.customProgramCacheKey.call(material);
  material.onBeforeCompile = (shader: WebGLProgramParametersWithUniforms, renderer) => {
    before.onBeforeCompile.call(material, shader, renderer);
    shader.uniforms.ogmLook = look;
    /* After vertex colours where the material has them, so they are recoloured as well. */
    const at = ['#include <color_fragment>', '#include <map_fragment>'].find((line) =>
      shader.fragmentShader.includes(line),
    );
    if (at)
      shader.fragmentShader = `uniform vec4 ogmLook;\n${shader.fragmentShader.replace(at, () => `${at}${RECOLOUR}`)}`;
  };
  material.customProgramCacheKey = () => `${cacheKey}|ogm-look`;
  material.needsUpdate = true;
  const entry: Recoloured = { look, before };
  recoloured.set(material, entry);
  return entry;
}

/**
 * Draws a figure in the colour the creator chose for its kind or group, and follows every change. The figure gets
 * materials of its own, so others that share the model keep their colours. Light, shadow and `emissive` still show.
 * Call the result when the figure goes.
 */
export function bindLook(
  looks: RuntimeLooks,
  root: Object3D,
  who: LookWho,
  { skip = [], own = false }: BindLookOptions = {},
): () => void {
  const binding = Symbol();
  const originals = new Map<Mesh, Material | Material[]>();
  const copies = new Map<Material, Material>();
  const entries: Recoloured[] = [];

  const bound = (material: Material): Material => {
    if ('isShaderMaterial' in material && material.isShaderMaterial) {
      if (!warned)
        console.warn(`bindLook: "${material.name || material.type}" has its own shader and keeps its colour`);
      warned = true;
      return material;
    }
    let copy = copies.get(material);
    if (!copy) {
      const known = recoloured.get(material);
      /* `clone` leaves the two program hooks behind. */
      const { onBeforeCompile, customProgramCacheKey } = known?.before ?? material;
      copy = own ? material : material.clone();
      const entry = own && known ? known : recolour(copy, { onBeforeCompile, customProgramCacheKey });
      entry.owner = binding;
      entries.push(entry);
      copies.set(material, copy);
    }
    return copy;
  };
  const visit = (node: Object3D): void => {
    if (skip.includes(node.name)) return;
    const mesh = node as Mesh;
    if (mesh.material) {
      originals.set(mesh, mesh.material);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map(bound) : bound(mesh.material);
    }
    node.children.forEach(visit);
  };
  visit(root);

  const paint = (tint: string | undefined) => {
    const [r, g, b] = [1, 3, 5].map((at) => (tint ? parseInt(tint.slice(at, at + 2), 16) / 255 : 0));
    for (const { look, owner } of entries) if (owner === binding) look.value.set(r!, g!, b!, tint ? AMOUNT : 0);
  };
  const follow = () => paint(looks.of(who).tint);
  follow();
  const stop = looks.onChange(follow);
  return () => {
    stop();
    if (own) return paint(undefined);
    for (const [mesh, material] of originals) mesh.material = material;
    for (const copy of copies.values()) copy.dispose();
  };
}
