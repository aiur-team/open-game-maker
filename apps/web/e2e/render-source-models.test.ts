// @vitest-environment node
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import sharp from 'sharp';
import { describe, expect, it } from 'vitest';

import { modelTextures } from '../tools/model-textures.mjs';
import { renderJobs } from '../tools/render-gltf.mjs';

const PACK = 'packs/demo/v1/extracted';
type Colour = [number, number, number];
const RED: Colour = [200, 20, 20];
const GREEN: Colour = [20, 200, 20];
const BLUE: Colour = [20, 20, 200];

async function library(files: Record<string, string | Buffer>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'ogm-render-source-'));
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, PACK, path)), { recursive: true });
    await writeFile(join(root, PACK, path), content);
  }
  return root;
}

const plain = ([r, g, b]: Colour) =>
  sharp({ create: { width: 4, height: 4, channels: 3, background: { r, g, b } } })
    .png()
    .toBuffer();

async function pixel(png: Buffer | string, x?: number, y?: number): Promise<number[]> {
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  const at = ((y ?? info.height >> 1) * info.width + (x ?? info.width >> 1)) * info.channels;
  return [...data.subarray(at, at + info.channels)];
}

/**
 * One upright square with what exporters leave behind: a picture path from the artist's machine, the black base colour
 * Maya gives a textured material, and Unreal's collision hull, which no model uses and which has no normals.
 */
function crateFbx(): string {
  const square = `Vertices: *12 {
			a: -1,-1,0,1,-1,0,1,1,0,-1,1,0
		}
		PolygonVertexIndex: *4 {
			a: 0,1,2,-4
		}`;
  return `; FBX 7.3.0 project file
FBXHeaderExtension:  {
	FBXVersion: 7300
}
Objects:  {
	Geometry: 11, "Geometry::Crate", "Mesh" {
		${square}
		LayerElementUV: 0 {
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "IndexToDirect"
			UV: *8 {
				a: 0,0,1,0,1,1,0,1
			}
			UVIndex: *4 {
				a: 0,1,2,3
			}
		}
	}
	Geometry: 12, "Geometry::Crate_ConvexHulls", "Mesh" {
		${square}
		LayerElementNormal: 0 {
			MappingInformationType: "ByPolygonVertex"
			ReferenceInformationType: "Direct"
		}
	}
	Model: 13, "Model::Crate", "Mesh" {
		Version: 232
	}
	Material: 14, "Material::MI_Paint", "" {
		ShadingModel: "phong"
		Properties70:  {
			P: "Diffuse", "Vector3D", "Vector", "",0,0,0
		}
	}
	Texture: 15, "Texture::Paint", "" {
		FileName: "C:\\art\\Crate_Colour.psd"
	}
	Video: 16, "Video::Paint", "Clip" {
		RelativeFilename: "C:\\art\\Crate_Colour.psd"
	}
}
Connections:  {
	C: "OO",13,0
	C: "OO",11,13
	C: "OO",14,13
	C: "OP",15,14, "DiffuseColor"
	C: "OO",16,15
}
`;
}

function skeletonFbx(): string {
  const bone = (id: number, name: string, up: number) => `	Model: ${id}, "Model::${name}", "LimbNode" {
		Properties70:  {
			P: "Lcl Translation", "Lcl Translation", "", "A",0,${up},0
		}
	}
`;
  return `; FBX 7.3.0 project file
FBXHeaderExtension:  {
	FBXVersion: 7300
}
Objects:  {
${bone(21, 'Hips', 0)}${bone(22, 'Spine', 1)}${bone(23, 'Head', 1)}}
Connections:  {
	C: "OO",21,0
	C: "OO",22,21
	C: "OO",23,22
}
`;
}

async function render(root: string, path: string) {
  const [result] = await renderJobs({
    root,
    jobs: [{ path: `${PACK}/${path}`, output: 'out.png' }],
    softwareGL: true,
  });
  return result;
}

describe('model source renderer', () => {
  it('draws an FBX with the picture that ships under the name it asks for, and skips the collision hull', async () => {
    const root = await library({ 'FBX/crate.fbx': crateFbx(), 'Textures/crate_colour.png': await plain(RED) });
    expect(await render(root, 'FBX/crate.fbx')).toMatchObject({ ok: true });
    const [red, green, blue] = await pixel(join(root, 'out.png'));
    expect(red).toBeGreaterThan(100);
    expect(Math.max(green!, blue!)).toBeLessThan(red! / 2);
  }, 60_000);

  it('leaves the collision shell and the lower-detail copies out of a glTF', async () => {
    const corners = Buffer.from(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer).toString('base64');
    const root = await library({
      'flower.gltf': JSON.stringify({
        asset: { version: '2.0' },
        scene: 0,
        scenes: [{ nodes: [0, 1, 2] }],
        nodes: ['Flower_ConvexHulls', 'Flower_LOD0', 'Flower_LOD1'].map((name) => ({ name, mesh: 0 })),
        meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
        buffers: [{ uri: `data:application/octet-stream;base64,${corners}`, byteLength: 36 }],
        bufferViews: [{ buffer: 0, byteLength: 36 }],
        accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
      }),
    });
    expect(await render(root, 'flower.gltf')).toMatchObject({ ok: true, analysis: { triangles: 1 } });
  }, 60_000);

  it('draws the plain shape, not a black one, when the picture is nowhere in the pack', async () => {
    const root = await library({ 'FBX/crate.fbx': crateFbx() });
    expect(await render(root, 'FBX/crate.fbx')).toMatchObject({ ok: true });
    expect(Math.min(...(await pixel(join(root, 'out.png'))))).toBeGreaterThan(100);
  }, 60_000);

  it('draws the bones of an animation that has no mesh', async () => {
    const root = await library({ 'walk.fbx': skeletonFbx() });
    expect(await render(root, 'walk.fbx')).toMatchObject({ ok: true });
    const { data } = await sharp(join(root, 'out.png')).raw().toBuffer({ resolveWithObject: true });
    let drawn = 0;
    for (let at = 0; at < data.length; at += 3) if (Math.abs(data[at]! - data[0]!) > 12) drawn++;
    // three's one-pixel line helper draws about 630 pixels here, which vanish at tile size.
    expect(drawn).toBeGreaterThan(1_200);
  }, 60_000);

  it('draws an OBJ in its material colours', async () => {
    const root = await library({
      'wall.obj': 'mtllib wall.mtl\nv -1 -1 0\nv 1 -1 0\nv 1 1 0\nv -1 1 0\nusemtl paint\nf 1 2 3 4\n',
      'wall.mtl': 'newmtl paint\nKd 0.05 0.05 0.8\n',
    });
    expect(await render(root, 'wall.obj')).toMatchObject({ ok: true });
    const [red, , blue] = await pixel(join(root, 'out.png'));
    expect(blue).toBeGreaterThan(red! * 2);
  }, 60_000);
});

describe('pictures for vendor models', () => {
  const ask = async (root: string, path: string, query: Record<string, string> = {}) =>
    (await pixel(await modelTextures(root)(`${PACK}/${path}`, new URLSearchParams(query)))).slice(0, 3);
  const WHITE = [255, 255, 255];

  it('takes the nearest of two pictures with the same name', async () => {
    const root = await library({
      'Farm/Textures/wood.png': await plain(RED),
      'Town/Textures/wood.png': await plain(GREEN),
    });
    expect(await ask(root, 'Town/FBX/C:/art/Wood.tga')).toEqual(GREEN);
    expect(await ask(root, 'Farm/FBX/wood.psd')).toEqual(RED);
  });

  it('finds the palette behind a working name, and guesses nothing else', async () => {
    const root = await library({
      'Textures/Alts/PolygonVikingRealm_Texture_01_A.png': await plain(RED),
      'Textures/Generic/Generic_01_A.png': await plain(GREEN),
    });
    expect(await ask(root, 'FBX/PolygonVikings2_Texture_01.psd')).toEqual(RED);
    expect(await ask(root, 'FBX/PolygonGeneric_Texture_01_A.psd')).toEqual(GREEN);
    expect(await ask(root, 'FBX/', { material: 'lambert1' })).toEqual(RED);
    // A tiling wall texture that was not shipped: a palette stretched over it would be noise.
    expect(await ask(root, 'FBX/PolygonShops_Walls_Texture_01.psd')).toEqual(WHITE);
    expect(await ask(root, 'FBX/', { material: 'lambert1', named: '' })).toEqual(WHITE);
  });

  it('uses no palette when two fit equally well', async () => {
    const root = await library({
      'Items/Textures/SimpleItems.png': await plain(RED),
      'Icons/Textures/SimpleIcons_Texture.png': await plain(GREEN),
    });
    expect(await ask(root, 'Items/FBX/', { material: 'lambert1' })).toEqual(RED);
    expect(await ask(root, 'Archive/', { material: 'lambert1' })).toEqual(WHITE);
  });

  it("prefers the pack's material map to the name in the file, but never leaves the pack", async () => {
    const root = await library({
      'Textures/T_Crate_BC.png': await plain(BLUE),
      'matmap.json': JSON.stringify({ paint: 'Textures/T_Crate_BC.png', escape: '../../../../secret.png' }),
    });
    await writeFile(join(root, 'secret.png'), await plain(RED));
    expect(await ask(root, 'FBX/', { material: 'MI_Paint', named: '' })).toEqual(BLUE);
    expect(await ask(root, 'FBX/', { material: 'M_Escape', named: '' })).toEqual(WHITE);
  });

  it('keeps alpha that cuts out a leaf and drops alpha that stores gloss', async () => {
    const leaf = Buffer.alloc(16 * 16 * 4, 90);
    const gloss = Buffer.alloc(16 * 16 * 4, 90);
    for (let at = 3; at < leaf.length; at += 4) leaf[at] = at < leaf.length / 2 ? 0 : 255;
    const encode = (data: Buffer) =>
      sharp(data, { raw: { width: 16, height: 16, channels: 4 } })
        .png()
        .toBuffer();
    const root = await library({ 'leaf.png': await encode(leaf), 'metal.png': await encode(gloss) });
    const texture = modelTextures(root);
    const channels = async (name: string) =>
      (await sharp(await texture(`${PACK}/${name}`, new URLSearchParams())).metadata()).channels;
    expect(await channels('leaf.png')).toBe(4);
    expect(await channels('metal.png')).toBe(3);
  });

  it('reads a TGA the right way up', async () => {
    // Uncompressed 1x2 BGR, stored bottom row first: green below, red above.
    const header = Buffer.from([0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 2, 0, 24, 0]);
    const root = await library({ 'bush.tga': Buffer.concat([header, Buffer.from([20, 200, 20, 20, 20, 200])]) });
    const png = await modelTextures(root)(`${PACK}/bush.tga`, new URLSearchParams());
    expect((await pixel(png, 0, 0)).slice(0, 3)).toEqual(RED);
    expect((await pixel(png, 0, 1)).slice(0, 3)).toEqual(GREEN);
  });

  it('does not write a preview for a model it cannot read', async () => {
    const root = await library({ 'broken.fbx': 'not a model' });
    const result = await render(root, 'broken.fbx');
    expect(result.ok).toBe(false);
    await expect(readFile(join(root, 'out.png'))).rejects.toMatchObject({ code: 'ENOENT' });
  }, 60_000);
});
