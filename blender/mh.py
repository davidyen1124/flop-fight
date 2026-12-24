"""MPFB2 (MakeHuman for Blender; code GPL, assets CC0, community packs CC0/CC-BY) inside a factory-startup background
Blender (copied from TaipeiWalk/art/people/blender/mh.py). Source: build/mpfb2/src (copy of TaipeiWalk's clone of
github.com/makehumancommunity/mpfb2); assets: build/mpfb-home/data (the files we use, copied from TaipeiWalk's
mpfb-home: makehuman_system_assets_cc0.zip + the community packs). README: setup."""
import os, sys
import bpy, addon_utils
HERE = os.path.dirname(os.path.abspath(__file__)); HOME = f'{HERE}/build/mpfb-home'; DATA = f'{HOME}/data'
TGT = f'{HERE}/build/mpfb2/src/mpfb/data/targets'
bpy.utils.extension_path_user = lambda *a, **k: HOME
sys.path.insert(0, f'{HERE}/build/mpfb2/src')
addon_utils.enable('mpfb', default_set=True, persistent=False)
from mpfb.services.humanservice import HumanService
from mpfb.services.targetservice import TargetService
from mpfb.entities.objectproperties import HumanObjectProperties
def age(years):
    """MPFB's age macro: 0 = 1 year, 0.1875 = 11, 0.5 = 25, 1 = 90"""
    if years <= 11: return (years - 1) / 10 * .1875
    if years <= 25: return .1875 + (years - 11) / 14 * .3125
    return .5 + (years - 25) / 65 * .5
def human(gender=1.0, years=40, weight=.5, muscle=.5, height=.5, proportions=.5, african=0.0, asian=0.0, caucasian=1.0):
    m = HumanService.create_human()
    vals = dict(gender=gender, age=age(years), weight=weight, muscle=muscle, height=height, proportions=proportions,
                cupsize=.5, firmness=.5, african=african, asian=asian, caucasian=caucasian)
    for k, v in vals.items(): HumanObjectProperties.set_value(k, v, entity_reference=m)
    TargetService.reapply_macro_details(m); return m
