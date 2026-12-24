"""Review renders: a neutral dim studio (a warm key from above like the ring lamps, a cool fill, a rim), cameras aimed by
look-at, and Cycles on the Metal GPU. Used by person.py (lab) and sheet.py."""
import math
import bpy
from mathutils import Vector
from util import gpu


def clear_studio():
    for o in list(bpy.data.objects):
        if o.get('studio'): bpy.data.objects.remove(o, do_unlink=True)


def look(o, eye, target, roll=0.0):
    o.location = eye
    d = Vector(target) - Vector(eye)
    o.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    if roll: o.rotation_euler.rotate_axis('Z', roll)


def camera(name, eye, target, lens=35.0):
    cd = bpy.data.cameras.new(name); cd.lens = lens; cd.sensor_width = 36; cd.sensor_height = 36; cd.sensor_fit = 'AUTO'
    cd.clip_start = .02; cd.clip_end = 200
    o = bpy.data.objects.new(name, cd); bpy.context.scene.collection.objects.link(o); o['studio'] = 1
    look(o, eye, target); return o


def area(name, eye, target, power, size, colour=(1, 1, 1)):
    ld = bpy.data.lights.new(name, 'AREA'); ld.energy = power; ld.size = size; ld.color = colour
    o = bpy.data.objects.new(name, ld); bpy.context.scene.collection.objects.link(o); o['studio'] = 1
    look(o, eye, target); return o


def kelvin(k):
    """approximate sRGB-linear white of a blackbody (Tanner Helland's fit), normalised to max 1"""
    t = k / 100
    r = 255 if t <= 66 else 329.698727446 * (t - 60) ** -0.1332047592
    g = 99.4708025861 * math.log(t) - 161.1195681661 if t <= 66 else 288.1221695283 * (t - 60) ** -0.0755148492
    b = 255 if t >= 66 else (0 if t <= 19 else 138.5177312231 * math.log(t - 10) - 305.0447927307)
    c = [max(0, min(255, x)) / 255 for x in (r, g, b)]
    c = [x / 12.92 if x <= .04045 else ((x + .055) / 1.055) ** 2.4 for x in c]
    m = max(c); return tuple(x / m for x in c)


def studio(centre=(0, 0, 1.0), scale=1.0, warm=3400, world=.035):
    """key: warm, above and in front (as the ring lamps); fill: cool, low and to the side; rim: behind"""
    clear_studio(); sc = bpy.context.scene
    if not sc.world: sc.world = bpy.data.worlds.new('w')
    sc.world.use_nodes = True; bg = sc.world.node_tree.nodes.get('Background')
    bg.inputs[0].default_value = (.55, .6, .7, 1); bg.inputs[1].default_value = world
    c = Vector(centre); s = scale
    area('key', c + Vector((1.2, -2.4, 2.6)) * s, c + Vector((0, 0, .2)) * s, 380 * s * s, 1.6 * s, kelvin(warm))
    area('fill', c + Vector((-2.6, -1.6, .2)) * s, c, 70 * s * s, 2.5 * s, kelvin(5600))
    area('rim', c + Vector((-.6, 2.6, 2.2)) * s, c + Vector((0, 0, .3)) * s, 220 * s * s, 1.2 * s, kelvin(4200))
    floor = bpy.data.objects.get('studio_floor')
    if floor is None:
        me = bpy.data.meshes.new('studio_floor'); r = 30
        me.from_pydata([(-r, -r, 0), (r, -r, 0), (r, r, 0), (-r, r, 0)], [], [(0, 1, 2, 3)])
        floor = bpy.data.objects.new('studio_floor', me); sc.collection.objects.link(floor); floor['studio'] = 1
        m = bpy.data.materials.new('studio_floor'); m.use_nodes = True
        p = m.node_tree.nodes['Principled BSDF']; p.inputs['Base Color'].default_value = (.09, .085, .08, 1); p.inputs['Roughness'].default_value = .8
        me.materials.append(m)
    view()


def view(exposure=0.0):
    sc = bpy.context.scene
    sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'None'; sc.view_settings.exposure = exposure
    sc.display_settings.display_device = 'sRGB'


def render(cam, path, w, h, spp=128, denoise=True):
    sc = bpy.context.scene; gpu(sc, spp, .01, denoise)
    sc.camera = cam; sc.render.resolution_x = w; sc.render.resolution_y = h; sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGB'
    sc.render.film_transparent = False; sc.render.filepath = path
    sc.cycles.max_bounces = 8; sc.cycles.transparent_max_bounces = 32
    bpy.ops.render.render(write_still=True)
