# Run inside UnrealEditor-Cmd (-run=pythonscript). Loads the Neo Tokyo main level, writes an inventory of every
# static mesh component, picks the densest street-sized square, and exports the actors in it as one .glb.
# Env: NT_OUT (output dir), NT_MAP (default /Game/NeoTokyo/Maps/L_MainLevel), NT_HALF (half side in cm, default 3000),
# NT_CENTER ("x,y" in cm to skip the density pick). Writes markers "NTX ..." to the log; ends "NTX done".
import json
import math
import os

import unreal

out = os.environ["NT_OUT"]
map_path = os.environ.get("NT_MAP", "/Game/NeoTokyo/Maps/L_MainLevel")
half = float(os.environ.get("NT_HALF", "3000"))
os.makedirs(out, exist_ok=True)

unreal.EditorLoadingAndSavingUtils.load_map(map_path)
world = unreal.EditorLevelLibrary.get_editor_world()
actors = unreal.EditorLevelLibrary.get_all_level_actors()
unreal.log("NTX loaded %s actors=%d" % (map_path, len(actors)))

rows = []
for a in actors:
    comps = a.get_components_by_class(unreal.StaticMeshComponent)
    if not comps:
        continue
    origin, extent = a.get_actor_bounds(False)
    inst = 0
    meshes = []
    for c in comps:
        m = c.get_editor_property("static_mesh")
        if m:
            meshes.append(m.get_path_name())
        if isinstance(c, unreal.InstancedStaticMeshComponent):
            inst += c.get_instance_count()
    rows.append({
        "name": a.get_name(), "class": a.get_class().get_name(),
        "x": origin.x, "y": origin.y, "z": origin.z,
        "ex": extent.x, "ey": extent.y, "ez": extent.z,
        "components": len(comps), "instances": inst, "meshes": sorted(set(meshes)),
    })
with open(os.path.join(out, "inventory.json"), "w") as f:
    json.dump(rows, f)
unreal.log("NTX inventory rows=%d" % len(rows))

# Density pick: count small/medium actors (props, not the sky or terrain) per square of side 2*half.
if os.environ.get("NT_CENTER"):
    cx, cy = [float(v) for v in os.environ["NT_CENTER"].split(",")]
else:
    cells = {}
    for r in rows:
        if max(r["ex"], r["ey"]) > half * 2:
            continue
        k = (math.floor(r["x"] / (half * 2)), math.floor(r["y"] / (half * 2)))
        cells[k] = cells.get(k, 0) + 1
    (kx, ky), n = max(cells.items(), key=lambda kv: kv[1])
    cx, cy = (kx + 0.5) * half * 2, (ky + 0.5) * half * 2
    unreal.log("NTX densest cell %s count=%d" % ((kx, ky), n))

picked = set()
names = []
for a in actors:
    if not a.get_components_by_class(unreal.StaticMeshComponent):
        continue
    origin, extent = a.get_actor_bounds(False)
    if max(extent.x, extent.y) > half * 4:  # skybox, landscape-sized shells
        continue
    if abs(origin.x - cx) <= half + extent.x and abs(origin.y - cy) <= half + extent.y:
        picked.add(a)
        names.append(a.get_name())
with open(os.path.join(out, "area.json"), "w") as f:
    json.dump({"map": map_path, "center": [cx, cy], "half": half, "actors": sorted(names)}, f)
unreal.log("NTX picked %d actors around %.0f,%.0f" % (len(picked), cx, cy))

opts = unreal.GLTFExportOptions()
opts.set_editor_property("bake_material_inputs", unreal.GLTFMaterialBakeMode.DISABLED)  # -nullrhi cannot bake
opts.set_editor_property("texture_image_format", unreal.GLTFTextureImageFormat.PNG)
opts.set_editor_property("export_lights", False)
opts.set_editor_property("export_cameras", False)
opts.set_editor_property("export_level_sequences", False)
opts.set_editor_property("export_vertex_colors", False)
glb = os.path.join(out, "area.glb")
msgs = unreal.GLTFExporter.export_to_gltf(world, glb, opts, picked)  # Python returns only the messages struct
unreal.log("NTX export errors=%d size=%d" % (len(msgs.errors), os.path.getsize(glb) if os.path.exists(glb) else -1))
unreal.log("NTX done")
