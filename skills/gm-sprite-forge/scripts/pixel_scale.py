"""The one pixel-scale contract for every 3D-to-sprite path (#2337). No Blender: the rigs and the tests import it.

scale = hero_px / (ref_height * UNIT_PX * sin 60 deg): a character of the pack's ref_height (its collection card's
collection_info.ref_height, world units) stands hero_px tall (the game's gm.lock.json pixel.hero_px, else 43).
Fitting each model to its own height is only an explicit, recorded option (fit=1), never a silent fallback.
"""
import math

UNIT_PX = 128 / (2 * math.sqrt(2))  # 1 world unit at the pack camera: one 128x64 tile edge
HERO_PX = 43.0
MISSING = ('missing pack ref_height: set collection_info.ref_height on the collection card (world height of the '
           "pack's standard character, measured at intake), pass it (--pack-card or --ref-height; ref_height= on the Blender "
           'rigs), or fit each model on purpose (--fit; fit=1 on the rigs)')


def pack_scale(hero_px, ref_height, unit_px=UNIT_PX):
    """World-to-render scale so a character ref_height tall stands hero_px tall on screen (unit_px: the rig's camera
    pixels per world unit, when its cell is not 128)."""
    if not ref_height or ref_height <= 0:
        raise ValueError(MISSING)
    return hero_px / (ref_height * unit_px * math.sin(math.radians(60)))
