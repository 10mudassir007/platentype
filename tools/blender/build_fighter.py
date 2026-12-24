"""
Builds public/models/fighter.glb for the 3D arena.

Source body: "GEO-body_male_realistic" from Blender Studio's Human Base Meshes
bundle (CC0), https://www.blender.org/download/demo-files/#assets

  blender -b --disable-autoexec human_base_meshes_bundle.blend \
      --python tools/blender/build_fighter.py -- public/models/fighter.glb [preview_dir]

The figure is exported in a rest A-pose with a small skeleton. Every strike is
posed at runtime with IK (components/arena3d), so no clips are baked here.
"""
import math
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

ARGS = sys.argv[sys.argv.index("--") + 1 :]
OUT = ARGS[0]
PREVIEW = ARGS[1] if len(ARGS) > 1 else None

# Rest joints for the left side in metres. +X is the figure's left, -Y forward.
SHOULDER = Vector((0.182, 0.018, 1.345))
ELBOW = Vector((0.293, 0.012, 1.110))
WRIST = Vector((0.372, -0.050, 0.885))
HIP = Vector((0.092, 0.000, 0.900))
KNEE = Vector((0.138, 0.012, 0.475))
ANKLE = Vector((0.172, 0.052, 0.090))
TOE = Vector((0.215, -0.100, 0.030))
FORE = (WRIST - ELBOW).normalized()
FIST = WRIST + FORE * 0.12


def mirror(v):
    return Vector((-v.x, v.y, v.z))


# ── gather the body and its eyes ──────────────────────────────────────
source = bpy.data.objects["GEO-body_male_realistic"]
for modifier in source.modifiers:
    if modifier.type == "MULTIRES":
        print("MULTIRES levels", modifier.total_levels)
        modifier.levels = min(1, modifier.total_levels)
        modifier.show_viewport = True
bpy.context.view_layer.update()

scene = bpy.data.scenes.new("Fighter")
bpy.context.window.scene = scene


def link(name, mesh):
    obj = bpy.data.objects.new(name, mesh)
    scene.collection.objects.link(obj)
    return obj


depsgraph = bpy.context.evaluated_depsgraph_get()
offset = source.matrix_world.translation.copy()
evaluated = source.evaluated_get(depsgraph) if source.name in depsgraph.objects else None
if evaluated is None:
    # The bundle keeps its bodies on hidden layers; link into our scene to evaluate.
    scene.collection.objects.link(source)
    source.hide_viewport = False
    source.hide_set(False)
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    evaluated = source.evaluated_get(depsgraph)
mesh = bpy.data.meshes.new_from_object(evaluated)
if source.name in scene.collection.objects:
    scene.collection.objects.unlink(source)
body = link("body", mesh)
print("BODY verts", len(mesh.vertices))

co = np.empty(len(mesh.vertices) * 3)
mesh.vertices.foreach_get("co", co)
co = co.reshape(-1, 3)
shift = np.array([(co[:, 0].min() + co[:, 0].max()) / 2, 0, co[:, 2].min()])
mesh.vertices.foreach_set("co", (co - shift).ravel())

eyes = []
for side in ("L", "R"):
    eye = bpy.data.objects[f"GEO-body_male_realistic.eye.{side}"]
    data = eye.data.copy()
    data.transform(Matrix.Translation(-offset - Vector(shift)) @ eye.matrix_world)
    eyes.append(link(f"eye{side}", data))


def clean(obj):
    while obj.data.materials:
        obj.data.materials.pop()
    for attribute in list(obj.data.attributes):
        if not attribute.is_required and not attribute.is_internal:
            obj.data.attributes.remove(attribute)
    for poly in obj.data.polygons:
        poly.use_smooth = True


for obj in [body, *eyes]:
    clean(obj)


def activate(obj, *others):
    bpy.ops.object.select_all(action="DESELECT")
    for other in others:
        other.select_set(True)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def apply_all(obj):
    activate(obj)
    for modifier in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=modifier.name)


# ── skeleton ──────────────────────────────────────────────────────────
rig = bpy.data.objects.new("rig", bpy.data.armatures.new("rig"))
scene.collection.objects.link(rig)
activate(rig)
bpy.ops.object.mode_set(mode="EDIT")


def bone(name, head, tail, parent=None, deform=True):
    item = rig.data.edit_bones.new(name)
    item.head, item.tail = head, tail
    item.parent = parent
    item.use_deform = deform
    return item


hips = bone("hips", Vector((0, 0.02, 0.93)), Vector((0, 0.02, 1.04)))
spine = bone("spine", Vector((0, 0.02, 1.04)), Vector((0, 0.03, 1.19)), hips)
chest = bone("chest", Vector((0, 0.03, 1.19)), Vector((0, 0.045, 1.42)), spine)
neck = bone("neck", Vector((0, 0.045, 1.42)), Vector((0, 0.02, 1.50)), chest)
head = bone("head", Vector((0, 0.02, 1.50)), Vector((0, 0.01, 1.69)), neck)
for side, f in (("L", lambda v: v), ("R", mirror)):
    clav = bone(f"clavicle{side}", f(Vector((0.03, 0.02, 1.38))), f(SHOULDER), chest)
    upper = bone(f"upperArm{side}", f(SHOULDER), f(ELBOW), clav)
    fore = bone(f"foreArm{side}", f(ELBOW), f(WRIST), upper)
    bone(f"hand{side}", f(WRIST), f(FIST), fore)
    thigh = bone(f"thigh{side}", f(HIP), f(KNEE), hips)
    shin = bone(f"shin{side}", f(KNEE), f(ANKLE), thigh)
    bone(f"foot{side}", f(ANKLE), f(TOE), shin)
bpy.ops.object.mode_set(mode="OBJECT")

activate(rig, body)
bpy.ops.object.parent_set(type="ARMATURE_AUTO")


def ramp(value, low, high):
    t = min(1, max(0, (value - low) / (high - low)))
    return t * t * (3 - 2 * t)


# Heat weights bleed the arms into the ribs and the waist into the pelvis.
# Hand those regions back so a raised guard or a twist cannot dent them.
arm_groups = {
    body.vertex_groups[name].index
    for name in ("upperArmL", "upperArmR", "clavicleL", "clavicleR", "foreArmL", "foreArmR")
}
for v in body.data.vertices:
    x, z = abs(v.co.x), v.co.z
    ribs = ramp(x, 0.165, 0.200) if z < 1.26 else 1.0
    if 1.26 <= z < 1.31 or ribs < 1:
        keep_arm = max(ribs, ramp(z, 1.22, 1.31))
        removed = 0.0
        for item in list(v.groups):
            if item.group in arm_groups:
                removed += item.weight * (1 - keep_arm)
                item.weight *= keep_arm
        if removed:
            body.vertex_groups["chest" if z > 1.17 else "spine"].add([v.index], removed, "ADD")
    pelvis = 1 - ramp(z, 1.01, 1.11)
    if z > 0.92 and x < 0.2 and pelvis > 0:
        for item in list(v.groups):
            item.weight *= 1 - pelvis
        body.vertex_groups["hips"].add([v.index], pelvis, "ADD")

activate(body)
bpy.ops.object.mode_set(mode="WEIGHT_PAINT")
bpy.ops.object.vertex_group_smooth(group_select_mode="ALL", factor=0.5, repeat=4)
bpy.ops.object.mode_set(mode="OBJECT")
unweighted = sum(1 for v in body.data.vertices if not v.groups)
print("UNWEIGHTED", unweighted)


def duplicate(obj, name):
    copy = obj.copy()
    copy.data = obj.data.copy()
    copy.name = name
    scene.collection.objects.link(copy)
    return copy


def keep(obj, predicate):
    """Delete every vertex the predicate rejects."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not predicate(v.co)], context="VERTS")
    bm.to_mesh(obj.data)
    bm.free()


def past_wrist(v):
    p = Vector((abs(v.x), v.y, v.z))
    return p.x > 0.30 and (p - WRIST).dot(FORE) > -0.005


# ── shorts: the body's own hips, pushed out and flared to the hem ─────
HEM, WAIST = 0.565, 0.985


def slab(bm, low, high):
    """Cut a clean horizontal band so hems never follow the face loops."""
    for height, normal in ((low, (0, 0, -1)), (high, (0, 0, 1))):
        bmesh.ops.bisect_plane(
            bm,
            geom=[*bm.verts, *bm.edges, *bm.faces],
            plane_co=(0, 0, height),
            plane_no=normal,
            clear_outer=True,
        )


def cloth(name, low, high, offset, thickness, smoothing):
    piece = duplicate(body, name)
    keep(piece, lambda v: low - 0.06 < v.z < high + 0.05 and abs(v.x) < 0.235)
    drape = piece.modifiers.new("drape", "SMOOTH")
    drape.factor, drape.iterations = 0.5, smoothing
    piece.modifiers.move(piece.modifiers.find("drape"), 0)
    activate(piece)
    bpy.ops.object.modifier_apply(modifier="drape")
    bm = bmesh.new()
    bm.from_mesh(piece.data)
    bm.normal_update()
    moves = []
    for v in bm.verts:
        n = Vector((v.normal.x, v.normal.y, 0))
        if n.length > 1e-4:
            n.normalize()
        moves.append((v, v.co + n * offset(v.co)))
    for v, position in moves:
        v.co = position
    slab(bm, low, high)
    bm.to_mesh(piece.data)
    bm.free()
    solid = piece.modifiers.new("solid", "SOLIDIFY")
    solid.thickness, solid.offset = thickness, -1
    piece.modifiers.move(piece.modifiers.find("solid"), 0)
    activate(piece)
    bpy.ops.object.modifier_apply(modifier="solid")
    return piece


def drape_offset(c):
    t = min(1, max(0, (WAIST - c.z) / (WAIST - HEM)))
    angle = math.atan2(c.y - 0.01, abs(c.x) - 0.10)
    folds = 0.007 * t * math.sin(angle * 6 + c.z * 8)
    return 0.017 + 0.036 * t**1.1 + folds


shorts = cloth("shorts", HEM, WAIST, drape_offset, 0.005, 26)
hip_group = shorts.vertex_groups["hips"]
for v in shorts.data.vertices:
    t = min(1, max(0, (v.co.z - 0.86) / 0.08))
    if t <= 0:
        continue
    for item in list(v.groups):
        if item.group != hip_group.index:
            shorts.vertex_groups[item.group].add([v.index], item.weight * (1 - t), "REPLACE")
    hip_group.add([v.index], t, "ADD")

# ── boots: the foot inflated and remeshed so the toes merge ───────────
BOOT_TOP = 0.235


def group_weights(obj, fn):
    obj.vertex_groups.clear()
    groups = {}
    for v in obj.data.vertices:
        for name, weight in fn(v.co).items():
            if weight <= 0:
                continue
            group = groups.get(name) or obj.vertex_groups.new(name=name)
            groups[name] = group
            group.add([v.index], weight, "REPLACE")


def skin(obj):
    obj.parent = rig
    for modifier in list(obj.modifiers):
        obj.modifiers.remove(modifier)
    obj.modifiers.new("Armature", "ARMATURE").object = rig


def remesh(obj, voxel, smoothing, ratio):
    modifier = obj.modifiers.new("remesh", "REMESH")
    modifier.mode, modifier.voxel_size = "VOXEL", voxel
    modifier = obj.modifiers.new("smooth", "SMOOTH")
    modifier.factor, modifier.iterations = 0.5, smoothing
    modifier = obj.modifiers.new("decimate", "DECIMATE")
    modifier.ratio = ratio
    apply_all(obj)
    for poly in obj.data.polygons:
        poly.use_smooth = True


boots = []
for sign, side in ((1, "L"), (-1, "R")):
    boot = duplicate(body, f"boot{side}")
    boot.modifiers.clear()
    boot.parent = None
    keep(boot, lambda v: v.z < BOOT_TOP and v.x * sign > 0.02)
    bm = bmesh.new()
    bm.from_mesh(boot.data)
    bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary])
    bm.normal_update()
    for v, p in [(v, v.co + v.normal * 0.011) for v in bm.verts]:
        v.co = p
    # A block through the toes closes the gaps before the remesh.
    toe = bmesh.ops.create_uvsphere(bm, u_segments=24, v_segments=16, radius=1)["verts"]
    place = (
        Matrix.Translation(Vector((sign * 0.212, -0.062, 0.030)))
        @ Matrix.Rotation(sign * 0.24, 4, "Z")
        @ Matrix.Diagonal((0.052, 0.098, 0.036, 1))
    )
    bmesh.ops.transform(bm, matrix=place, verts=toe)
    bm.to_mesh(boot.data)
    bm.free()
    remesh(boot, 0.006, 14, 0.30)
    for v in boot.data.vertices:
        v.co.z = max(v.co.z, 0.0)

    def weights(c, side=side):
        t = min(1, max(0, (c.z - 0.075) / 0.075))
        t = t * t * (3 - 2 * t)
        return {f"shin{side}": t, f"foot{side}": 1 - t}

    group_weights(boot, weights)
    skin(boot)
    boots.append(boot)

# ── gloves: fist, thumb and cuff merged into one leather shell ────────
gloves, bands = [], []
for sign, side, f in ((1, "L", lambda v: v), (-1, "R", mirror)):
    axis = f(FORE)
    front = Vector((0, -1, 0))
    front = (front - axis * front.dot(axis)).normalized()
    palm = axis.cross(front).normalized()
    if palm.x * sign > 0:
        palm = -palm
    # Columns: front (thumb side), axis (reach), palm (toward the body).
    frame = Matrix((front, axis, palm)).transposed().to_4x4()
    frame.translation = f(WRIST)

    bm = bmesh.new()

    def ball(center, radii, bend=0.0):
        verts = bmesh.ops.create_uvsphere(bm, u_segments=32, v_segments=20, radius=1)["verts"]
        local = Matrix.Translation(center) @ Matrix.Rotation(bend, 4, "X") @ Matrix.Diagonal((*radii, 1))
        bmesh.ops.transform(bm, matrix=frame @ local, verts=verts)

    ball((0.000, 0.098, -0.004), (0.069, 0.076, 0.062))
    ball((0.002, 0.120, 0.014), (0.066, 0.056, 0.058))
    ball((0.000, 0.042, 0.000), (0.052, 0.066, 0.047))
    ball((0.054, 0.082, 0.034), (0.026, 0.052, 0.026), 0.20)
    cuff = bmesh.ops.create_cone(
        bm, cap_ends=True, segments=40, radius1=0.053, radius2=0.045, depth=0.115
    )["verts"]
    bmesh.ops.transform(
        bm,
        matrix=frame @ Matrix.Translation((0, -0.028, 0)) @ Matrix.Rotation(-math.pi / 2, 4, "X"),
        verts=cuff,
    )
    data = bpy.data.meshes.new(f"glove{side}")
    bm.to_mesh(data)
    bm.free()
    glove = link(f"glove{side}", data)
    remesh(glove, 0.0045, 9, 0.22)
    group_weights(glove, lambda c, side=side: {f"hand{side}": 1})
    skin(glove)
    gloves.append(glove)

    # A slim trim band around the cuff picks up the theme accent.
    bpy.ops.mesh.primitive_torus_add(
        major_segments=48, minor_segments=10, major_radius=0.0510, minor_radius=0.0052
    )
    band = bpy.context.active_object
    band.data.transform(Matrix.Diagonal((1, 1, 1.9, 1)))
    band.data.transform(
        frame @ Matrix.Translation((0, -0.034, 0)) @ Matrix.Rotation(-math.pi / 2, 4, "X")
    )
    band.name = f"band{side}"
    group_weights(band, lambda c, side=side: {f"hand{side}": 1})
    skin(band)
    bands.append(band)

waist = cloth("waistband", 0.955, 1.000, lambda c: 0.0225, 0.012, 26)
# The band sits on the pelvis: a twisting waist must not pull its edge about.
group_weights(waist, lambda c: {"hips": 1})
skin(waist)

# ── trim what the clothes hide, attach the eyes, merge by material ────
keep(
    body,
    lambda v: not past_wrist(v)
    and v.z > BOOT_TOP - 0.03
    and not (0.63 < v.z < 0.945 and abs(v.x) < 0.235),
)
reduce = body.modifiers.new("decimate", "DECIMATE")
reduce.ratio = min(1.0, 13000 / max(1, len(body.data.polygons) * 2) * 2)
body.modifiers.move(body.modifiers.find("decimate"), 0)
activate(body)
if reduce.ratio < 0.98:
    bpy.ops.object.modifier_apply(modifier="decimate")
else:
    body.modifiers.remove(reduce)

for eye in eyes:
    group_weights(eye, lambda c: {"head": 1})
    skin(eye)


def finish(target, parts, name, color):
    if parts:
        activate(target, *parts)
        bpy.ops.object.join()
    target.name = target.data.name = name
    clean(target)
    material = bpy.data.materials.new(name)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*color, 1)
    shader.inputs["Roughness"].default_value = 0.6
    material.diffuse_color = (*color, 1)
    target.data.materials.append(material)
    activate(target)
    bpy.ops.object.vertex_group_limit_total(group_select_mode="ALL", limit=4)
    bpy.ops.object.vertex_group_normalize_all(group_select_mode="ALL", lock_active=False)
    print("PART", name, len(target.data.vertices), "verts")
    return target


parts = [
    finish(body, eyes, "skin", (0.86, 0.86, 0.86)),
    finish(shorts, [], "shorts", (0.05, 0.055, 0.07)),
    finish(boots[0], boots[1:], "boots", (0.80, 0.80, 0.80)),
    finish(gloves[0], gloves[1:], "gloves", (0.92, 0.92, 0.92)),
    finish(bands[0], [bands[1], waist], "trim", (0.05, 0.70, 0.68)),
]

activate(rig, *parts)
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    use_selection=True,
    export_animations=False,
    export_texcoords=False,
    export_yup=True,
    export_apply=False,
    export_skins=True,
    export_def_bones=False,
)

if PREVIEW:
    camera = bpy.data.objects.new("camera", bpy.data.cameras.new("camera"))
    scene.collection.objects.link(camera)
    scene.camera = camera
    camera.data.type, camera.data.ortho_scale = "ORTHO", 1.85
    scene.render.engine = "BLENDER_WORKBENCH"
    scene.render.resolution_x = scene.render.resolution_y = 800
    scene.display.shading.color_type = "MATERIAL"
    scene.display.shading.show_cavity = True
    rig.hide_render = True
    for name, yaw in (("front", 0.0), ("quarter", 0.8), ("back", 2.7)):
        camera.location = (5 * math.sin(yaw), -5 * math.cos(yaw), 0.86)
        camera.rotation_euler = (math.pi / 2, 0, yaw)
        scene.render.filepath = f"{PREVIEW}/fighter_{name}.png"
        bpy.ops.render.render(write_still=True, scene=scene.name)
