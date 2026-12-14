"""Fit, animate and render one rig/motion cell through the pack camera (Blender 4.3, CPU; #1202 rig spike).

Usage: blender -b --factory-startup --python render_motion.py -- <out_dir> <spec.json> [key=value ...]
mask=1 also renders mask_<row>_<col>.png (white where the base-colour texture is cloth: pale and unsaturated, the
undergarments) through the same camera and frames, for the pixel finish's cloth ramp; mask_only=1 renders only those.
albedo=1 also renders alb_<row>_<col>.png at the same poses for finish C4.
blade_only=1 renders nothing and writes blade.json for blade.py (which way the weapon's edge faces per frame).
spec: {"mesh": glb, "rotz": deg, "motion": {"kind": "kaykit"|"bvh"|"handkey"|"none", "path", "action",
       "frames": [f0, f1] | "auto", "loop": true, "foot_ik": true, "clip": "walk"|"attack"},
       "weapon": {"path": glb, "bone": "hand.R", "length": 0.3, "spin": deg, "pitch": deg, "roll": deg}}
       With "rigged" (rigged.py) the body arrives rigged: no fit, no retarget.py, no stance, no IK.
keys: rows=1,2 (sheet rows E=0 SE=1 S=2 ...)  frames=15  cell=128  height_px=43 (hero_px)  ref_height=<the pack's;
      required, ../pixel_scale.py>  fit=0 (1: fit the rest pose to height_px instead; recorded)
      origin_row=88  engine=cycles|workbench
      samples=32 supersample=1 threads=6 filter=1.5 (Cycles pixel filter width; 0.01: no anti-aliasing, finish C)
Camera, light and scale match gpu_bake_rig.py: orthographic, 60 deg from vertical, yaw 45; the rig's rest pose in the
S view is scaled so the pack's ref_height stands height_px tall (fit=1: the rig itself does). Writes raw_<row>_<col>.png, feet.json (screen px of each foot's heel and ball per
frame, scored by score_cell.py), fit.json (landmarks, skinning report, retarget report) and render.json.
"""
import json
import math
import os
import sys
import time

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import fit_rig  # noqa: E402
import retarget  # noqa: E402
import rigged  # noqa: E402
import albedo_frames  # noqa: E402
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from pixel_scale import pack_scale  # noqa: E402

argv = sys.argv[sys.argv.index('--') + 1:]
OUT, SPEC = argv[0], json.load(open(argv[1]))
P = {'rows': '1,2', 'frames': 15, 'cell': 128, 'height_px': 43.0, 'ref_height': 0.0, 'fit': 0.0, 'origin_row': 88.0, 'engine': 'cycles',
     'samples': 32, 'supersample': 1, 'threads': 6, 'filter': 1.5, 'sun_elev': 55.0, 'sun_az': -60.0, 'sun_energy': 4.0, 'sky': 0.35,
     'mask': 0.0, 'mask_only': 0.0, 'albedo': 0.0, 'blade_only': 0.0, 'mask_s': 0.16, 'mask_v': 0.5}
for kv in argv[2:]:
    k, v = kv.split('=', 1)
    P[k] = v if k in ('rows', 'engine') else float(v)
CELL, SS, N = int(P['cell']), int(P['supersample']), int(P['frames'])
UNIT_PX = CELL / (2 * math.sqrt(2))


def scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    # Auxiliary mask and albedo passes use Cycles even when the colour pass uses workbench.
    sc.cycles.filter_width = P['filter']
    if P['engine'] == 'workbench':  # silhouettes for fast motion scoring (masks only)
        sc.render.engine = 'BLENDER_WORKBENCH'
        sc.display.shading.light = 'FLAT'
        sc.display.shading.color_type = 'TEXTURE'
        if P['filter'] < 0.1:  # finish C: workbench has no pixel filter, only its own anti-aliasing
            sc.display.render_aa = 'OFF'
    else:
        sc.render.engine = 'CYCLES'
        sc.cycles.device = 'CPU'
        sc.cycles.samples = int(P['samples'])
        sc.cycles.use_denoising = False
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = int(P['threads'])
    sc.render.resolution_x = sc.render.resolution_y = CELL * SS
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.view_settings.view_transform = 'Standard'
    world = bpy.data.worlds.new('w')
    world.use_nodes = True
    world.node_tree.nodes['Background'].inputs['Strength'].default_value = P['sky']
    world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.75, 0.8, 0.9, 1)
    sc.world = world
    cam = bpy.data.cameras.new('cam')
    cam.type = 'ORTHO'
    cam.ortho_scale = CELL / UNIT_PX
    cam.shift_y = P['origin_row'] / CELL - 0.5
    co = bpy.data.objects.new('cam', cam)
    sc.collection.objects.link(co)
    co.rotation_euler = (math.radians(60), 0, math.radians(45))
    co.location = -(co.rotation_euler.to_matrix() @ Vector((0, 0, -1))) * 30
    cam.clip_end = 100
    sc.camera = co
    sun = bpy.data.lights.new('sun', 'SUN')
    sun.angle = math.radians(8)
    sun.energy = P['sun_energy']
    so = bpy.data.objects.new('sun', sun)
    sc.collection.objects.link(so)
    so.rotation_euler = (math.radians(90 - P['sun_elev']), 0, math.radians(45 + P['sun_az']))
    return sc


def matte(ob):
    for m in ob.data.materials:  # as the Stage 1 bake: no metallic sheen from generated PBR maps
        if m and m.use_nodes:
            b = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            if b:
                for name, val in (('Metallic', 0.0), ('Roughness', 0.85)):
                    for link in list(b.inputs[name].links):
                        m.node_tree.links.remove(link)
                    b.inputs[name].default_value = val


def mask_materials(ob, wob):
    """Emission only: white where the body's base-colour texture is cloth (saturation < mask_s, value > mask_v, in sRGB),
    pure red on the weapon (its own colours in the pixel finish) and black elsewhere (skin, eyes). As
    hero-base/tools/e_mask.py, the Stage 1 still's mask."""
    for o, cloth in ((ob, True), (wob, False)):
        if o is None:
            continue
        for m in o.data.materials:
            if not (m and m.use_nodes):
                continue
            nt = m.node_tree
            bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
            lk = bsdf.inputs['Base Color'].links if bsdf else []
            tex = lk[0].from_node if cloth and lk and lk[0].from_node.type == 'TEX_IMAGE' else None
            em = nt.nodes.new('ShaderNodeEmission')
            em.inputs['Color'].default_value = (0, 0, 0, 1) if cloth else (1, 0, 0, 1)
            if tex:
                gam = nt.nodes.new('ShaderNodeGamma')
                gam.inputs['Gamma'].default_value = 1 / 2.2  # the texture is linear; the thresholds are sRGB
                hsv = nt.nodes.new('ShaderNodeSeparateColor')
                hsv.mode = 'HSV'
                s_lt, v_gt, both = (nt.nodes.new('ShaderNodeMath') for _ in range(3))
                s_lt.operation, v_gt.operation, both.operation = 'LESS_THAN', 'GREATER_THAN', 'MULTIPLY'
                s_lt.inputs[1].default_value, v_gt.inputs[1].default_value = P['mask_s'], P['mask_v']
                for a, b in ((tex.outputs['Color'], gam.inputs['Color']), (gam.outputs['Color'], hsv.inputs['Color']),
                             (hsv.outputs[1], s_lt.inputs[0]), (hsv.outputs[2], v_gt.inputs[0]),
                             (s_lt.outputs[0], both.inputs[0]), (v_gt.outputs[0], both.inputs[1]),
                             (both.outputs[0], em.inputs['Color'])):
                    nt.links.new(a, b)
            out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
            nt.links.new(em.outputs['Emission'], out.inputs['Surface'])


def weapon(rig, w):
    """A separate weapon mesh on a hand bone: its longest axis along the grip, scaled to `length` (rig units)."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=w['path'])
    new = [o for o in bpy.data.objects if o not in before]
    ob, M = fit_rig.prepare(new, 0.0, apply_pose=False)
    v = fit_rig.verts(ob)
    ext = v.max(0) - v.min(0)
    ax = int(ext.argmax())  # the long axis becomes the grip axis (bone-local X: across the fist)
    s = w.get('length', 0.3) / ext[ax]
    lo = v.min(0)
    grip = lo.copy()
    grip[ax] = lo[ax] + ext[ax] * w.get('grip', 0.25)  # hold near the end of the handle
    for i in range(3):
        if i != ax:
            grip[i] = (v[:, i].min() + v[:, i].max()) / 2
    to_x = {0: Matrix(), 1: Matrix.Rotation(-math.pi / 2, 4, 'Z'), 2: Matrix.Rotation(math.pi / 2, 4, 'Y')}[ax]
    # spin turns the weapon about its own long axis; pitch tips its head toward the fingers (bone Z), e.g. to hang an
    # axe lower; roll turns it about the hand bone (Y), e.g. to stand a bow upright
    ob.data.transform(Matrix.Rotation(math.radians(w.get('roll', 0)), 4, 'Y') @
                      Matrix.Rotation(math.radians(w.get('pitch', 0)), 4, 'Z') @
                      Matrix.Rotation(math.radians(w.get('spin', 0)), 4, 'X') @ to_x @ Matrix.Scale(s, 4) @
                      Matrix.Translation(Vector(-grip)))
    pb = rig.pose.bones[w.get('bone', 'hand.R')]
    ob.parent = rig
    ob.parent_type = 'BONE'
    ob.parent_bone = pb.name
    # parent space is the bone tail; put the grip at 60% along the hand
    ob.matrix_parent_inverse = Matrix()
    ob.location = (0, -pb.bone.length * 0.4, 0)
    matte(ob)
    return ob


def motion(rig, mo):
    kind = mo.get('kind', 'none')
    if kind == 'none':
        return {}
    if kind == 'handkey':
        import handkey
        return handkey.build(rig, mo, N)
    src = retarget.import_source('bvh' if kind == 'bvh' else 'gltf', mo['path'], mo.get('action'))
    if kind == 'bvh':
        bpy.context.scene.render.fps = 30
    fr = mo.get('frames', 'auto')
    loop = mo.get('loop', mo.get('clip', 'walk') == 'walk')  # an attack is a one-shot unless a spec says otherwise
    m = retarget.bone_map(src)
    if fr == 'auto' or not fr:
        a = src.animation_data.action
        f0, f1 = a.frame_range
        if loop and kind == 'bvh':
            f0, f1 = retarget.pick_cycle(src, m, f0, f1)
        elif kind == 'bvh':
            f0, f1 = retarget.pick_strike(src, m, f0, f1, mo.get('seconds', 1.1), mo.get('fps', 30.0))
    else:
        f0, f1 = fr
    rep = retarget.retarget(src, rig, f0, f1, n=N, loop=loop, foot_ik=mo.get('foot_ik', True), mapping=m,
                          stance=mo.get('stance'))
    bpy.data.objects.remove(src)
    return rep


def foot_points(rig):
    out = {}
    for s in 'LR':
        f = rig.pose.bones[f'foot.{s}']
        h = rig.pose.bones[f'heel.02.{s}']
        out[s] = {'ball': rig.matrix_world @ f.tail, 'heel': rig.matrix_world @ ((h.head + h.tail) / 2)}
    return out


def fitted(spec):
    """Fit once per mesh: the fitted mesh, rig and weights are cached beside the mesh's cells and appended after."""
    cache = spec.get('rig_cache')
    key = {'mesh': os.path.abspath(spec['mesh']), 'mtime': os.path.getmtime(spec['mesh']), 'rotz': spec.get('rotz', 0),
           'fit_rig': os.path.getmtime(fit_rig.__file__)}  # a new mesh, turn or fitter refits
    if cache and os.path.exists(cache) and os.path.exists(cache + '.json') and \
            json.load(open(cache + '.json')).get('key') == key:
        with bpy.data.libraries.load(cache) as (src, dst):
            dst.objects = ['fit_mesh', 'rig']
        for o in dst.objects:
            bpy.context.scene.collection.objects.link(o)
        info = json.load(open(cache + '.json'))
        lm = {k: (np.array(v) if isinstance(v, list) else v) for k, v in info['landmarks'].items()}
        return dst.objects[0], dst.objects[1], lm, info['skin'] | {'cached': cache}
    ob, rig, lm, rep = fit_rig.fit(spec['mesh'], spec.get('rotz', 0), debug=f'{OUT}/landmarks.png')
    if cache:
        ob.name, rig.name = 'fit_mesh', 'rig'
        bpy.ops.file.pack_all()
        bpy.data.libraries.write(cache, {ob, rig}, fake_user=True)
        json.dump({'key': key, 'landmarks': {k: (v.tolist() if hasattr(v, 'tolist') else v) for k, v in lm.items()},
                   'skin': rep},
                  open(cache + '.json', 'w'))
    return ob, rig, lm, rep


def mask_frames(sc, root, rows, ob, wob, goto):
    """The cloth mask for every frame, before the colour frames (the mask pass replaces the materials, so the colour
    pass runs on copies)."""
    keep = {o: [m.copy() if m else None for m in o.data.materials] for o in (ob, wob) if o}
    mask_materials(ob, wob)
    engine, samples = sc.render.engine, getattr(sc.cycles, 'samples', 1)
    sc.render.engine, sc.cycles.samples = 'CYCLES', 4
    sc.cycles.use_denoising = False  # after a workbench scene: this Blender build has no OpenImageDenoise
    for row in rows:
        root.rotation_euler = (0, 0, math.radians(135 - 45 * row))
        for col in range(N):
            goto(col)
            sc.render.filepath = f'{OUT}/mask_{row}_{col}.png'
            bpy.ops.render.render(write_still=True)
    sc.render.engine, sc.cycles.samples = engine, samples
    for o, mats in keep.items():
        for i, m in enumerate(mats):
            o.data.materials[i] = m


def blade_frames(rig, wob, goto):
    """blade.json: per frame, the weapon head's centroid, the haft direction (the axis `spin` turns about) and the
    blade direction (haft -> edge), in world space. The head is the far end from the grip; the blade is its vertices'
    mean offset across the haft."""
    w = SPEC['weapon']
    h = (Matrix.Rotation(math.radians(w.get('roll', 0)), 3, 'Y') @
         Matrix.Rotation(math.radians(w.get('pitch', 0)), 3, 'Z') @ Vector((1, 0, 0)))
    v = np.array([tuple(p.co) for p in wob.data.vertices])
    t = v @ np.array(h)
    far = t.max() if t.max() >= -t.min() else t.min()
    head = v[t / far > 0.7]
    across = head - np.outer(head @ np.array(h), np.array(h))
    b = Vector(across.mean(0))
    if b.length < 0.05 * float(np.abs(t).max()):  # a double-bit axe or a sword: no one edge to turn toward the swing
        sys.exit('blade_only: the weapon head is symmetric about its haft, so it has no single edge to face the swing')
    frames = []
    for col in range(N):
        goto(col)
        bpy.context.view_layer.update()
        M = wob.matrix_world
        frames.append({'head': list(M @ Vector(head.mean(0))), 'haft': list(M.to_3x3() @ h),
                       'blade': list(M.to_3x3() @ b)})
    json.dump({'weapon': w, 'blade_offset': b.length, 'frames': frames}, open(f'{OUT}/blade.json', 'w'), indent=1)


def main():
    t0 = time.time()
    sc = scene()
    os.makedirs(OUT, exist_ok=True)
    if SPEC.get('rigged'):
        ob, rig, times, offsets, mrep = rigged.setup(SPEC, N)
        lm, rep = {}, {'rigged': SPEC['rigged']['path']}
    else:
        ob, rig, lm, rep = fitted(SPEC)
    matte(ob)
    if SPEC.get('rigged') and SPEC.get('weapon'):  # a vendor rig's hand roll and scale are its own
        bpy.context.view_layer.update()
        if 'roll' not in SPEC['weapon']:
            SPEC['weapon']['roll'] = rigged.weapon_roll(rig, SPEC['weapon']['bone'])
        rig.data.pose_position = 'REST'
        bpy.context.view_layer.update()
        SPEC['weapon']['length'] = rigged.weapon_length(rig, ob, SPEC['weapon'].get('length', 0.3))
        rig.data.pose_position = 'POSE'
    wob = weapon(rig, SPEC['weapon']) if SPEC.get('weapon') else None
    if not SPEC.get('rigged'):
        mrep = motion(rig, SPEC.get('motion', {}))
    root = bpy.data.objects.new('root', None)
    sc.collection.objects.link(root)
    rig.parent = root
    base = rig.location.copy()

    def goto(col):  # sheet frame col: the fitted rig is keyed at 1..N; a rigged one plays its clip at its own times
        if SPEC.get('rigged'):
            rigged.goto(rig, base, times[col], offsets[col])
        else:
            sc.frame_set(1 + col)
    rig.data.pose_position = 'REST'
    root.rotation_euler = (0, 0, math.radians(45))  # S view
    bpy.context.view_layer.update()
    ys = []
    dg = bpy.context.evaluated_depsgraph_get()
    for o in [ob] + ([wob] if wob else []):
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        ys += [world_to_camera_view(sc, sc.camera, ev.matrix_world @ v.co).y for v in me.vertices if o is ob]
        ev.to_mesh_clear()
    fit = P['fit'] or (P['blade_only'] and not P['ref_height'])  # blade.py measures direction only: no pack scale needed
    s = P['height_px'] / ((max(ys) - min(ys)) * CELL) if fit else pack_scale(P['height_px'], P['ref_height'], UNIT_PX)
    root.scale = (s, s, s)
    rig.data.pose_position = 'POSE'
    os.makedirs(OUT, exist_ok=True)
    if P['blade_only']:  # no render, and the cell's frames stay: where the weapon's edge points, for blade.py
        blade_frames(rig, wob, goto)
        return
    rows = [int(r) for r in str(P['rows']).split(',')]
    masks = P['mask'] or P['mask_only']
    for old in os.listdir(OUT):
        if old.endswith('.png') and (old.startswith('mask_') or (old.startswith(('raw_', 'alb_')) and not P['mask_only'])):
            os.remove(os.path.join(OUT, old))
    if masks:
        mask_frames(sc, root, rows, ob, wob, goto)
    if P['mask_only']:  # the colour frames, feet and reports from the full render stay as they were
        return
    if P['albedo']:
        albedo_frames.render_albedo(sc, root, rows, N, goto, OUT)
    feet = {}
    for row in rows:
        root.rotation_euler = (0, 0, math.radians(135 - 45 * row))
        feet[row] = []
        for col in range(N):
            goto(col)
            fp = rigged.foot_points(rig, SPEC['rigged']['feet']) if SPEC.get('rigged') else foot_points(rig)
            feet[row].append({sd: {k: list(world_to_camera_view(sc, sc.camera, w))[:2] + [w.z]
                                   for k, w in d.items()} for sd, d in fp.items()})
            sc.render.filepath = f'{OUT}/raw_{row}_{col}.png'
            bpy.ops.render.render(write_still=True)
    def px(w):  # camera-view [0, 1] coordinates -> cell pixels (x right, y down)
        x, y = world_to_camera_view(sc, sc.camera, w)[:2]
        return [x * CELL, (1 - y) * CELL]
    for row in feet:  # keep world height for contact
        for fr in feet[row]:
            for d in fr.values():
                for k, (x, y, z) in d.items():
                    d[k] = [x * CELL, (1 - y) * CELL, z]
    forward = {}
    for row in rows:  # the screen direction the character faces in each row: the ground moves against it
        root.rotation_euler = (0, 0, math.radians(135 - 45 * row))
        bpy.context.view_layer.update()
        o = root.matrix_world.translation
        a, b = px(o), px(o + root.matrix_world.to_3x3().normalized() @ Vector((0, -1, 0)))
        forward[row] = [b[0] - a[0], b[1] - a[1]]
    json.dump({'cell': CELL, 'scale': s, 'unit_px': UNIT_PX, 'forward': forward, 'feet': feet},
              open(f'{OUT}/feet.json', 'w'))
    json.dump({'landmarks': {k: (v.tolist() if hasattr(v, 'tolist') else v) for k, v in lm.items()},
               'skin': rep, 'motion': {k: v for k, v in mrep.items() if k != 'map'}, 'map': mrep.get('map')},
              open(f'{OUT}/fit.json', 'w'), indent=1, default=str)
    json.dump({'blender': bpy.app.version_string, 'backend': 'CPU', 'engine': P['engine'], 'samples': int(P['samples']),
               'cell': CELL, 'scale': s, 'render_minutes': round((time.time() - t0) / 60, 2), 'params': P,
               'spec': SPEC}, open(f'{OUT}/render.json', 'w'), indent=1)


main()
