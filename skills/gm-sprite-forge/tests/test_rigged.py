"""Checks for rigged.py (#1282 bake-off): the plain copy retarget and the facing turn.

Arm C's whole point is that a standard retarget, with none of retarget.py's rebuild, carries the source motion over
as it is. So a target whose rest pose differs from the source's (an A-pose body driven by a T-pose clip) must still
end with every bone pointing where the source bone points, and the body must be turned to face the pack camera's
-Y from its feet alone.
"""
import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

COPY = '''
import sys, json, math
import bpy
from mathutils import Vector, Matrix
sys.path.insert(0, sys.argv[sys.argv.index('--') + 1])
import rigged
out = sys.argv[sys.argv.index('--') + 2]
bpy.ops.wm.read_factory_settings(use_empty=True)

def arm(name, arm_dir):
    a = bpy.data.armatures.new(name)
    o = bpy.data.objects.new(name, a)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.mode_set(mode='EDIT')
    def bone(n, h, t, parent=None):
        b = a.edit_bones.new(n); b.head, b.tail = h, t
        if parent: b.parent = a.edit_bones[parent]; b.use_connect = False
    bone('hips', (0, 0, 1.0), (0, 0, 1.1))
    bone('upper', (0.2, 0, 1.5), (0.2 + 0.3 * arm_dir[0], 0, 1.5 + 0.3 * arm_dir[1]), 'hips')
    bone('lower', (0.2 + 0.3 * arm_dir[0], 0, 1.5 + 0.3 * arm_dir[1]),
         (0.2 + 0.6 * arm_dir[0], 0, 1.5 + 0.6 * arm_dir[1]), 'upper')
    bpy.ops.object.mode_set(mode='OBJECT')
    o.animation_data_create()
    return o

src = arm('src', (1, 0))                                        # T-pose arm, straight out to the side
tgt = arm('tgt', (math.cos(math.radians(-45)), math.sin(math.radians(-45))))  # A-pose arm, 45 degrees down
act = bpy.data.actions.new('lift')
src.animation_data.action = act
pb = src.pose.bones['upper']
pb.rotation_mode = 'XYZ'
for f, ang in ((1, 0.0), (11, 30.0)):                           # swing the arm 30 degrees about its own X
    pb.rotation_euler = (math.radians(ang), 0, 0)
    pb.keyframe_insert('rotation_euler', frame=f)
mp = {'hips': 'hips', 'upper': 'upper', 'lower': 'lower'}
rigged.copy_rotations(src, tgt, mp, 'hips', 'hips', [1.0, 11.0])
res = {}
for i, f in enumerate((1, 11)):
    bpy.context.scene.frame_set(f)
    bpy.context.view_layer.update()
    s = (src.matrix_world @ src.pose.bones['lower'].head) - (src.matrix_world @ src.pose.bones['upper'].head)
    bpy.context.scene.frame_set(1 + i)
    bpy.context.view_layer.update()
    t = (tgt.matrix_world @ tgt.pose.bones['lower'].head) - (tgt.matrix_world @ tgt.pose.bones['upper'].head)
    res[str(f)] = {'src': list(s.normalized()), 'tgt': list(t.normalized())}
json.dump(res, open(out, 'w'))
'''

FACING = '''
import sys, json, math
import bpy
sys.path.insert(0, sys.argv[sys.argv.index('--') + 1])
import rigged
out = sys.argv[sys.argv.index('--') + 2]
bpy.ops.wm.read_factory_settings(use_empty=True)
a = bpy.data.armatures.new('a'); o = bpy.data.objects.new('a', a)
bpy.context.scene.collection.objects.link(o); bpy.context.view_layer.objects.active = o
bpy.ops.object.mode_set(mode='EDIT')
for s, x in (('L', 0.1), ('R', -0.1)):                         # feet point +X: the body faces +X
    f = a.edit_bones.new('foot' + s); f.head, f.tail = (x, 0, 0.1), (x + 0.1, 0, 0.02)
    t = a.edit_bones.new('toe' + s); t.head, t.tail = (x + 0.1, 0, 0.02), (x + 0.15, 0, 0.02)
bpy.ops.object.mode_set(mode='OBJECT')
turn = rigged.facing_turn(o, {'L': ['footL', 'toeL'], 'R': ['footR', 'toeR']})
json.dump({'turn_deg': math.degrees(turn)}, open(out, 'w'))
'''

RECOVERY = '''
import sys, json
import bpy
sys.path.insert(0, sys.argv[sys.argv.index('--') + 1])
import rigged
out = sys.argv[sys.argv.index('--') + 2]
bpy.ops.wm.read_factory_settings(use_empty=True)

def arm(name, z):
    a = bpy.data.armatures.new(name)
    rig = bpy.data.objects.new(name, a)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    b = a.edit_bones.new('hips')
    b.head, b.tail = (0, 0, z), (0, 0, z + .1)
    bpy.ops.object.mode_set(mode='OBJECT')
    rig.animation_data_create()
    return rig

src = arm('source', .2)   # the vendor's FBX bind pose is already down
tgt = arm('target', 1.0)
act = bpy.data.actions.new('recover')
src.animation_data.action = act
pb = src.pose.bones['hips']
for f, z in ((1, 0.0), (11, 0.8)):
    # The bone's local Y axis is aligned with world Z.
    pb.location = (0.0, z, 0.0)
    pb.keyframe_insert('location', frame=f)
rigged.copy_rotations(src, tgt, {'hips': 'hips'}, 'hips', 'hips', [1.0, 11.0], reference_frame=11.0)
heights = []
for f in (1, 2):
    bpy.context.scene.frame_set(f)
    bpy.context.view_layer.update()
    heights.append((tgt.matrix_world @ tgt.pose.bones['hips'].head).z)
invalid = []
for value in (float('nan'), float('inf'), True, '11', 0, 12):
    try:
        rigged._reference_frame({'reference_frame': value}, (1, 11))
    except ValueError as e:
        invalid.append(str(e))
json.dump({'heights': heights, 'invalid': invalid,
           'valid': rigged._reference_frame({'reference_frame': 11}, (1, 11)),
           'omitted': rigged._reference_frame({}, (1, 11))}, open(out, 'w'))
'''

RECOVERY_SETUP = '''
import sys, json, math
import bpy
from mathutils import Matrix, Vector
sys.path.insert(0, sys.argv[sys.argv.index('--') + 1])
import rigged
out = sys.argv[sys.argv.index('--') + 2]
bpy.ops.wm.read_factory_settings(use_empty=True)

def arm(name, z, forward):
    a = bpy.data.armatures.new(name)
    rig = bpy.data.objects.new(name, a)
    bpy.context.scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.mode_set(mode='EDIT')
    def bone(name, head, tail, parent=None):
        b = a.edit_bones.new(name)
        b.head, b.tail = head, tail
        if parent:
            b.parent = a.edit_bones[parent]
    hip = Vector((0, 0, z))
    shoulder = hip + Vector((0, 0, .3))
    bone('hips', hip, hip + Vector((0, 0, .1)))
    bone('upper', shoulder, shoulder + .3 * forward)
    bone('lower', shoulder + .3 * forward, shoulder + .6 * forward, 'upper')
    for side, x in (('L', .1), ('R', -.1)):
        heel = Vector((x, 0, .05))
        ball = heel + .12 * forward
        bone('foot' + side, heel, ball)
        bone('toe' + side, ball, ball + .05 * forward, 'foot' + side)
    bpy.ops.object.mode_set(mode='OBJECT')
    rig.animation_data_create()
    return rig

def rotate(rig, bone, frame, yaw, twist=0):
    # Author a world yaw plus an axial twist relative to this bone's actual
    # local axes. The upright source has a different roll from its bind pose.
    pb = rig.pose.bones[bone]
    rest = pb.bone.matrix_local.to_3x3()
    turn = Matrix.Rotation(math.radians(yaw), 3, 'Z')
    axial = Matrix.Rotation(math.radians(twist), 3, 'Y')
    pb.rotation_mode = 'QUATERNION'
    pb.rotation_quaternion = (rest.inverted() @ turn @ rest @ axial).to_quaternion()
    pb.keyframe_insert('rotation_quaternion', frame=frame)

def rotation(rig, bone):
    return (rig.matrix_world @ rig.pose.bones[bone].matrix).to_3x3().normalized()

def feet_direction(rig):
    bones = rig.pose.bones
    return sum((rig.matrix_world @ bones['toe' + side].head -
                rig.matrix_world @ bones['foot' + side].head for side in ('L', 'R')), Vector()).normalized()

src = arm('downed bind rig', .2, Vector((1, 0, 0)))
tgt = arm('upright target rig', 1.0, Vector((0, -1, 0)))
act = bpy.data.actions.new('getup')
src.animation_data.action = act
for frame, lift, yaw, twist in ((1, 0, 0, 0), (5, .35, 35, 15), (9, .65, 75, 40), (11, .8, 90, 60)):
    src.pose.bones['hips'].location = (0, lift, 0)
    src.pose.bones['hips'].keyframe_insert('location', frame=frame)
    rotate(src, 'upper', frame, yaw, twist)
    for side in ('L', 'R'):
        rotate(src, 'foot' + side, frame, yaw)

bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, .5))
body = bpy.context.active_object
body.modifiers.new('skin', 'ARMATURE').object = tgt
sc = bpy.context.scene
feet = {'L': ['footL', 'toeL'], 'R': ['footR', 'toeR']}
mp = {b.name: b.name for b in tgt.data.bones}
# The upright frame's feet face +Y, so a measured camera turn of pi sends
# them to -Y. The bind frame's feet face +X and would give a different turn.
camera = Matrix.Rotation(math.pi, 3, 'Z')
sc.frame_set(11)
bpy.context.view_layer.update()
reference = camera @ rotation(src, 'upper')
target_rest = rotation(tgt, 'upper')
expected = []
for frame in (1, 5, 9):
    sc.frame_set(frame)
    bpy.context.view_layer.update()
    sample = camera @ rotation(src, 'upper')
    # At the upright reference the arm points along the same direction as
    # the target rest arm; only the source's relative rotation should copy.
    expected.append((sample @ reference.inverted() @ target_rest,
                     camera @ feet_direction(src)))

# Stub file imports only. setup, load, grounding, reference resolution,
# facing, retarget, and the original source sampling all run normally.
rigged._import = lambda path: ([tgt, body], []) if path == 'target' else ([src], [act])
spec = {'rigged': {'path': 'target', 'hips': 'hips', 'feet': feet},
        'motion': {'kind': 'copy', 'path': 'source', 'action': 'getup', 'map': mp, 'src_hips': 'hips',
                   'frames': [1, 9], 'reference_frame': 11, 'sample': 'even', 'loop': False}}
_, rig, times, offsets, report = rigged.setup(spec, 3)
checks = []
base = rig.location.copy()
for time, offset, (expected_arm, expected_feet) in zip(times, offsets, expected):
    rigged.goto(rig, base, time, offset)
    bpy.context.view_layer.update()
    checks.append({'rotation_dot': abs(rotation(rig, 'upper').to_quaternion().dot(expected_arm.to_quaternion())),
                   'facing_dot': feet_direction(rig).dot(expected_feet)})
json.dump({'frames': report['frames'], 'source_times': report['times'],
           'reference': report['reference_frame'], 'target_times': times, 'checks': checks}, open(out, 'w'))
'''

WEAPON = '''
import sys, json, math
import bpy
from mathutils import Vector, Matrix
sys.path.insert(0, sys.argv[sys.argv.index('--') + 1])
import rigged
out = sys.argv[sys.argv.index('--') + 2]
bpy.ops.wm.read_factory_settings(use_empty=True)
a = bpy.data.armatures.new('a'); rig = bpy.data.objects.new('a', a)
bpy.context.scene.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
h = a.edit_bones.new('hand'); h.head, h.tail = (0.5, 0, 1.0), (0.5, 0, 0.9)   # a hand hanging down
h.roll = math.radians(70)                                                     # an arbitrary vendor roll
bpy.ops.object.mode_set(mode='OBJECT')
rig.scale = (0.5, 0.5, 0.5)                                                   # a rig at half scale
bpy.ops.mesh.primitive_cube_add(size=1)
body = bpy.context.active_object
body.scale = (0.3, 0.3, 2.0)                                                  # 2 m tall before the rig's scale
body.parent = rig
bpy.context.view_layer.update()
roll = rigged.weapon_roll(rig, 'hand')
R = (rig.matrix_world @ a.bones['hand'].matrix_local).to_3x3().normalized()
axis = R @ (Matrix.Rotation(math.radians(roll), 3, 'Y') @ Vector((1, 0, 0)))
json.dump({'axis': list(axis.normalized()), 'length': rigged.weapon_length(rig, body, 0.75)}, open(out, 'w'))
'''

GROUND = '''
import sys, json
import bpy
sys.path.insert(0, sys.argv[sys.argv.index('--') + 1])
import rigged
out = sys.argv[sys.argv.index('--') + 2]
bpy.ops.wm.read_factory_settings(use_empty=True)
a = bpy.data.armatures.new('a'); rig = bpy.data.objects.new('a', a)
bpy.context.scene.collection.objects.link(rig); bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode='EDIT')
b = a.edit_bones.new('hips'); b.head, b.tail = (0, 0, 0), (0, 0, 0.1)    # origin at the hips, as Hyper3D's
bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.mesh.primitive_cube_add(size=1)
body = bpy.context.active_object
body.scale = (0.3, 0.3, 1.0)                                              # 1 m tall, centred on the hips
body.parent = rig
lift = rigged.ground(rig, body)
zs = [(body.matrix_world @ v.co).z for v in body.data.vertices]
json.dump({'lift': lift, 'min': min(zs), 'max': max(zs)}, open(out, 'w'))
'''

ACTION = '''
import sys, json
import bpy
sys.path.insert(0, sys.argv[sys.argv.index('--') + 1])
import rigged
out = sys.argv[sys.argv.index('--') + 2]
bpy.ops.wm.read_factory_settings(use_empty=True)
target = bpy.data.actions.new('Walk')        # the target rig's own file brought a clip named Walk
source = bpy.data.actions.new('Walk')        # the copy source's Walk, renamed Walk.001 by Blender
got = rigged._action('Walk', [source]).name
try:
    rigged._action('Run', [source])
    missing = 'found'
except SystemExit:
    missing = 'failed'
json.dump({'got': got, 'source': source.name, 'missing': missing}, open(out, 'w'))
'''


def run_blender(script):
    with tempfile.TemporaryDirectory() as t:
        p, out = Path(t) / 's.py', Path(t) / 'out.json'
        p.write_text(script)
        env = os.environ | {'PYTHONPATH': os.environ.get('OGM_FORGE_SITE', '')}
        subprocess.run(['blender', '-b', '--factory-startup', '--python-use-system-env', '--python-exit-code', '1',
                        '--python', str(p), '--', str(ROOT / 'scripts/motion'), str(out)],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=env)
        return json.loads(out.read_text())


@unittest.skipUnless(shutil.which('blender'), 'needs Blender 4.3')
class CopyTest(unittest.TestCase):
    def test_an_a_pose_target_follows_a_t_pose_source(self):
        got = run_blender(COPY)
        for f, d in got.items():
            dot = sum(a * b for a, b in zip(d['src'], d['tgt']))
            self.assertGreater(dot, 0.999, (f, d))  # within ~2.5 degrees: the rest-pose gap is gone
        self.assertLess(sum(a * b for a, b in zip(got['1']['src'], got['11']['src'])), 0.95)  # the source did move

    def test_getup_uses_the_standing_endpoint_for_hip_height(self):
        got = run_blender(RECOVERY)
        self.assertAlmostEqual(got['heights'][0], 0.2, places=4)
        self.assertAlmostEqual(got['heights'][1], 1.0, places=4)
        self.assertEqual(len(got['invalid']), 6)
        self.assertTrue(all('reference_frame' in message for message in got['invalid']))
        self.assertEqual(got['valid'], 11)
        self.assertIsNone(got['omitted'])

    def test_getup_setup_uses_upright_alignment_without_resampling_the_clip(self):
        got = run_blender(RECOVERY_SETUP)
        self.assertEqual(got['frames'], [1, 9])
        self.assertEqual(got['source_times'], [1.0, 5.0, 9.0])
        self.assertEqual(got['target_times'], [1.0, 2.0, 3.0])
        self.assertEqual(got['reference'], 11)  # valid outside the sample window, inside the source action
        self.assertEqual(len(got['checks']), 3)
        for check in got['checks']:
            self.assertGreater(check['facing_dot'], 0.999, check)
            self.assertGreater(check['rotation_dot'], 0.999, check)


@unittest.skipUnless(shutil.which('blender'), 'needs Blender 4.3')
class FacingTest(unittest.TestCase):
    def test_a_body_facing_plus_x_is_turned_to_minus_y(self):
        turn = run_blender(FACING)['turn_deg'] % 360
        self.assertAlmostEqual(turn, 270, delta=1)  # +X turned by -90 (= 270) degrees faces -Y



@unittest.skipUnless(shutil.which('blender'), 'needs Blender 4.3')
class WeaponTest(unittest.TestCase):
    def test_a_vendor_hand_holds_the_weapon_forward_at_body_scale(self):
        got = run_blender(WEAPON)
        self.assertLess(got['axis'][1], -0.999, got)  # the haft points forward (-Y) whatever the hand's roll
        # 0.75 is sized for a 1.8 m body: a 1 m body (2 m mesh in a half-scale rig) gets 0.75 / 1.8 of a metre,
        # which is 2 * 0.75 / 1.8 in the rig's own units
        self.assertAlmostEqual(got['length'], 0.75 * 1.0 / 1.8 / 0.5, places=3)


@unittest.skipUnless(shutil.which('blender'), 'needs Blender 4.3')
class GroundTest(unittest.TestCase):
    def test_a_body_whose_origin_is_at_the_hips_stands_on_the_ground(self):
        # The camera puts z = 0 on the pack's origin row: a body left hanging half below it rendered with its feet
        # under the pack character's (arm B, Hyper3D)
        got = run_blender(GROUND)
        self.assertAlmostEqual(got['min'], 0.0, places=4)
        self.assertAlmostEqual(got['max'], 1.0, places=4)  # lifted, not squashed
        self.assertAlmostEqual(got['lift'], 0.5, places=4)


@unittest.skipUnless(shutil.which('blender'), 'needs Blender 4.3')
class ActionTest(unittest.TestCase):
    def test_a_copy_source_clip_never_resolves_to_the_target_rigs_clip(self):
        # Both files carry a Walk: the exact name now belongs to the target's, so a lookup over every action in the
        # scene would play the target's own clip and call it the copy
        got = run_blender(ACTION)
        self.assertEqual(got['got'], got['source'])
        self.assertEqual(got['missing'], 'failed')


if __name__ == '__main__':
    unittest.main()
