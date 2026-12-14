#!/bin/bash
# variants.sh <export-dir> <gltfpack>: build the measured variants from the UE export (area*.glb, lods-textures.json,
# textures/) into <export-dir>/v-*.glb. Needs NT_NODE_MODULES pointing at a package.json whose node_modules has
# @gltf-transform/core. Ends "exit=<n> nt-variants".
set -eu
D=$1
G=$2
H=$(cd "$(dirname "$0")" && pwd)
cd "$D"
# The pack's own LODs barely help (83 of the area's 102 meshes have only LOD0, none use Nanite), so LOD0 is the source.
node "$H/attach-textures.mjs" area.glb lods-textures.json textures v-tex.glb
# Instancing (EXT_mesh_gpu_instancing), meshopt compression, KTX2 (BasisU ETC1S) textures; colour 1024, normals 512.
"$G" -i v-tex.glb -o v-ktx.glb -mi -cc -tc -tl 1024 -tl normal 512
# Plus mesh decimation to 25 % and 10 % of the triangles (the 10 % one with smaller textures too).
"$G" -i v-tex.glb -o v-ktx-si25.glb -mi -cc -tc -tl 1024 -tl normal 512 -si 0.25
"$G" -i v-tex.glb -o v-ktx-si10.glb -mi -cc -tc -tl 512 -tl normal 256 -si 0.1
echo "exit=0 nt-variants"
