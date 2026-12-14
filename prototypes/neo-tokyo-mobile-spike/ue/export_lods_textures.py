# Second pass in UnrealEditor-Cmd, after export_area.py: for the actors in area.json, record each mesh's LOD and Nanite
# data, export the textures each material samples (texture parameters, as PNG), and export the same area at the pack's
# lower LODs (area-lod1.glb, area-lod2.glb). Env: NT_OUT (same dir as export_area.py). Ends "NTX done".
import json
import os
import re

import unreal

out = os.environ["NT_OUT"]
# Same roles as attach-textures.mjs.
ROLE = re.compile(r"base.?colou?r|albedo|diffuse|^colou?r|^bc$|^d$|normal|^n$|emiss|glow", re.I)
area = json.load(open(os.path.join(out, "area.json")))
wanted = set(area["actors"])
unreal.EditorLoadingAndSavingUtils.load_map(area["map"])
world = unreal.EditorLevelLibrary.get_editor_world()
picked = [a for a in unreal.EditorLevelLibrary.get_all_level_actors() if a.get_name() in wanted]
unreal.log("NTX picked %d of %d" % (len(picked), len(wanted)))

meshes, materials = {}, {}
for a in picked:
    for c in a.get_components_by_class(unreal.StaticMeshComponent):
        m = c.get_editor_property("static_mesh")
        if not m:
            continue
        p = m.get_path_name()
        if p not in meshes:
            lods = m.get_num_lods()
            nanite = m.get_editor_property("nanite_settings").get_editor_property("enabled")
            meshes[p] = {"nanite": bool(nanite), "lods": [m.get_num_triangles(i) for i in range(lods)]}
        for mi in c.get_materials():
            if mi:
                materials[mi.get_name()] = mi

tex_dir = os.path.join(out, "textures")
os.makedirs(tex_dir, exist_ok=True)
mat_rows, done = {}, {}
for name, mi in materials.items():
    row = {}
    if isinstance(mi, unreal.MaterialInstance):
        for pv in mi.get_editor_property("texture_parameter_values"):
            tex = pv.get_editor_property("parameter_value")
            if not tex:
                continue
            key = str(pv.get_editor_property("parameter_info").get_editor_property("name"))
            if not ROLE.search(key):  # packed masks (ORM, ARH...) are not attached; skip their slow 4K PNG export
                continue
            tp = tex.get_path_name()
            if tp not in done:
                f = os.path.join(tex_dir, tex.get_name() + ".png")
                task = unreal.AssetExportTask()
                task.set_editor_property("object", tex)
                task.set_editor_property("filename", f)
                task.set_editor_property("automated", True)
                task.set_editor_property("prompt", False)
                task.set_editor_property("replace_identical", True)
                ok = os.path.exists(f) or unreal.Exporter.run_asset_export_task(task)  # resume after a restart
                done[tp] = {"file": os.path.basename(f) if ok else None, "srgb": bool(tex.get_editor_property("srgb")),
                            "size": [tex.blueprint_get_size_x(), tex.blueprint_get_size_y()]}
            row[key] = done[tp]
        parent = mi.get_editor_property("parent")
        row["_parent"] = parent.get_name() if parent else None
    mat_rows[name] = row
json.dump({"meshes": meshes, "materials": mat_rows}, open(os.path.join(out, "lods-textures.json"), "w"))
unreal.log("NTX meshes=%d materials=%d textures=%d" % (len(meshes), len(mat_rows), len(done)))

sel = set(picked)
for lod in (1, 2):
    opts = unreal.GLTFExportOptions()
    opts.set_editor_property("bake_material_inputs", unreal.GLTFMaterialBakeMode.DISABLED)
    opts.set_editor_property("texture_image_format", unreal.GLTFTextureImageFormat.NONE)
    opts.set_editor_property("export_lights", False)
    opts.set_editor_property("export_cameras", False)
    opts.set_editor_property("export_level_sequences", False)
    opts.set_editor_property("export_vertex_colors", False)
    opts.set_editor_property("default_level_of_detail", lod)
    glb = os.path.join(out, "area-lod%d.glb" % lod)
    unreal.GLTFExporter.export_to_gltf(world, glb, opts, sel)
    unreal.log("NTX lod%d size=%d" % (lod, os.path.getsize(glb) if os.path.exists(glb) else -1))
unreal.log("NTX done")
