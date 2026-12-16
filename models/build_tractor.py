# Builds the Cascade Haul tractor in Blender and writes models/tractor.glb.
# Game space is Y-up, +Z forward, origin on the ground under the drive axles.
# Blender is Z-up and the glTF exporter turns Blender -Y into glTF +Z.
import math
import os

import bmesh
import bpy
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tractor.glb")

bpy.ops.wm.read_factory_settings(use_empty=True)


def T(x, y, z):
    """Game (x, up, forward) to Blender (x, -forward, up)."""
    return (x, -z, y)


def image(name, w, h, paint):
    img = bpy.data.images.new(name, w, h, alpha=True)
    px = np.ones((h, w, 4), dtype=np.float32)
    paint(px)
    img.pixels.foreach_set(np.flipud(px).reshape(-1))
    img.pack()
    try:
        img.colorspace_settings.name = "sRGB"
    except Exception:
        pass
    return img


def paint_panels(px):
    h, w, _ = px.shape
    px[:, :, 0] = 0.56
    px[:, :, 1] = 0.11
    px[:, :, 2] = 0.11
    px[:, :, 3] = 1
    px[::16, :, :3] *= 0.62
    px[:, ::28, :3] *= 0.72
    for y in range(6, h, 18):
        for x in range(8, w, 32):
            px[y : y + 2, x : x + 2, :3] *= 0.35
    px[: h // 7, :, :3] *= 0.78
    px[-h // 10 :, :, :3] = px[-h // 10 :, :, :3] * 0.5 + np.array([0.9, 0.9, 0.9]) * 0.5


def paint_cast(px):
    h, w, _ = px.shape
    rng = np.random.default_rng(4)
    n = 0.75 + 0.35 * rng.random((h, w, 1))
    px[:, :, 0] = 0.22 * n[:, :, 0]
    px[:, :, 1] = 0.24 * n[:, :, 0]
    px[:, :, 2] = 0.22 * n[:, :, 0]
    px[:, :, 3] = 1
    px[::12, :, :3] *= 0.7


def paint_tread(px):
    h, w, _ = px.shape
    px[:, :] = (0.045, 0.045, 0.045, 1)
    px[:, ::7, :3] = 0.015
    px[::11, :, :3] *= 0.55


def paint_diamond(px):
    h, w, _ = px.shape
    px[:, :] = (0.16, 0.17, 0.18, 1)
    for i in range(-h, w, 10):
        for y in range(h):
            x = i + y
            if 0 <= x < w:
                px[y, x, :3] = 0.45


TEX_PAINT = image("paint", 256, 256, paint_panels)
TEX_CAST = image("cast", 128, 128, paint_cast)
TEX_TREAD = image("tread", 128, 64, paint_tread)
TEX_PLATE = image("plate", 128, 128, paint_diamond)


def material(name, color, rough, metal, tex=None, alpha=1.0, emit=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    if "Coat Weight" in bsdf.inputs and metal < 0.5 and alpha == 1:
        bsdf.inputs["Coat Weight"].default_value = 0.35
        if "Coat Roughness" in bsdf.inputs:
            bsdf.inputs["Coat Roughness"].default_value = 0.25
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
        try:
            mat.blend_method = "BLEND"
        except Exception:
            pass
        try:
            mat.surface_render_method = "BLENDED"
        except Exception:
            pass
    if emit:
        key = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
        bsdf.inputs[key].default_value = (*color, 1)
        bsdf.inputs["Emission Strength"].default_value = emit
    if tex is not None:
        node = mat.node_tree.nodes.new("ShaderNodeTexImage")
        node.image = tex
        mat.node_tree.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


M_PAINT = material("paint", (0.56, 0.11, 0.11), 0.38, 0.35, TEX_PAINT)
M_CHROME = material("chrome", (0.78, 0.8, 0.82), 0.22, 1.0)
M_DARK = material("dark", (0.07, 0.075, 0.08), 0.55, 0.4)
M_RUBBER = material("rubber", (0.02, 0.02, 0.02), 0.85, 0.0, TEX_TREAD)
M_RIM = material("rim", (0.62, 0.64, 0.66), 0.28, 0.95)
M_ENGINE = material("engine", (0.2, 0.22, 0.2), 0.62, 0.55, TEX_CAST)
M_TRANS = material("transmission", (0.12, 0.13, 0.14), 0.48, 0.7)
M_GLASS = material("glass", (0.04, 0.07, 0.09), 0.05, 0.1, alpha=0.35)
M_HEAD = material("head", (1.0, 0.96, 0.82), 0.2, 0.0, emit=1.4)
M_TAIL = material("tail", (0.55, 0.02, 0.02), 0.3, 0.0, emit=0.6)
M_AMBER = material("amber", (0.8, 0.45, 0.05), 0.3, 0.0, emit=0.8)
M_PLATE = material("plate", (0.2, 0.2, 0.21), 0.7, 0.5, TEX_PLATE)


def activate(ob):
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def apply_tf(ob, rot=False):
    activate(ob)
    bpy.ops.object.transform_apply(location=False, rotation=rot, scale=True)


def parent_keep(ob, parent):
    if parent is None:
        return ob
    mw = ob.matrix_world.copy()
    ob.parent = parent
    ob.matrix_world = mw
    return ob


def shade(ob, smooth=False):
    activate(ob)
    if smooth:
        bpy.ops.object.shade_smooth()
    else:
        bpy.ops.object.shade_flat()


def bevel(ob, width=0.035, segments=2):
    activate(ob)
    mod = ob.modifiers.new("Bevel", "BEVEL")
    mod.width = width
    mod.segments = segments
    mod.limit_method = "ANGLE"
    mod.angle_limit = math.radians(35)
    bpy.ops.object.modifier_apply(modifier=mod.name)


def box(name, w, h, d, mat, x, y, z, parent=None, rot_x=0.0, do_bevel=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=T(x, y, z))
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = (w, d, h)
    ob.rotation_euler = (rot_x, 0, 0)
    apply_tf(ob, rot=True)
    ob.data.materials.append(mat)
    if do_bevel:
        bevel(ob, do_bevel)
    shade(ob, False)
    return parent_keep(ob, parent)


def cylinder(name, radius, length, mat, x, y, z, axis="y", parent=None, verts=24):
    bpy.ops.mesh.primitive_cylinder_add(radius=radius, depth=length, vertices=verts, location=T(x, y, z))
    ob = bpy.context.active_object
    ob.name = name
    if axis == "x":
        ob.rotation_euler = (0, math.pi / 2, 0)
    elif axis == "z":
        ob.rotation_euler = (math.pi / 2, 0, 0)
    apply_tf(ob, rot=True)
    ob.data.materials.append(mat)
    shade(ob, True)
    return parent_keep(ob, parent)


def empty(name, x, y, z, parent=None):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_type = "PLAIN_AXES"
    ob.empty_display_size = 0.15
    ob.location = T(x, y, z)
    bpy.context.collection.objects.link(ob)
    return parent_keep(ob, parent)


def hood_mesh():
    z0, z1 = 4.35, 7.12
    x0, x1 = -0.82, 0.82
    yb = 1.22
    yt0, yt1 = 2.18, 1.62
    verts = [T(x, y, z) for z, yt in ((z0, yt0), (z1, yt1)) for x, y in (
        (x0, yb), (x1, yb), (x1, yt), (x0, yt),
    )]
    # 0..3 rear (bottom L, bottom R, top R, top L), 4..7 front
    faces = [
        (0, 4, 5, 1),  # bottom
        (3, 2, 6, 7),  # top
        (4, 5, 6, 7),  # nose
        (0, 1, 2, 3),  # cowl
        (0, 3, 7, 4),  # left
        (1, 5, 6, 2),  # right
    ]
    me = bpy.data.meshes.new("Hood")
    me.from_pydata(verts, [], faces)
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new("Hood", me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(M_PAINT)
    bevel(ob, 0.03, 2)
    shade(ob, False)
    return ob


def fender(x, z):
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.7, minor_radius=0.075,
        major_segments=24, minor_segments=8,
        location=T(x, 0.52, z),
    )
    ob = bpy.context.active_object
    ob.name = "Fender"
    ob.rotation_euler = (0, math.pi / 2, 0)
    apply_tf(ob, rot=True)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    mw = ob.matrix_world
    doomed = [v for v in bm.verts if (mw @ v.co).z < 0.48]
    bmesh.ops.delete(bm, geom=doomed, context="VERTS")
    bm.to_mesh(ob.data)
    bm.free()
    ob.data.materials.append(M_PAINT)
    shade(ob, True)
    return ob


def wheel(parent, x, z):
    y = 0.52
    side = 1 if x > 0 else -1
    cylinder("Tire", 0.52, 0.28, M_RUBBER, x, y, z, "x", parent, 28)
    cylinder("Rim", 0.31, 0.3, M_RIM, x, y, z, "x", parent, 20)
    cylinder("Hub", 0.11, 0.34, M_CHROME, x, y, z, "x", parent, 16)
    face = x + side * 0.16
    for i in range(6):
        a = i * math.tau / 6
        cylinder("Lug", 0.022, 0.05, M_CHROME, face, y + math.cos(a) * 0.18, z + math.sin(a) * 0.18, "x", parent, 8)
    cylinder("Disc", 0.36, 0.06, M_DARK, x - side * 0.02, y, z, "x", parent, 20)


def build():
    # Frame rails and the hardware that hangs on them.
    for s in (-1, 1):
        box("Rail", 0.14, 0.32, 8.5, M_DARK, s * 0.42, 0.78, 2.45)
    for z in (0.2, 2.2, 4.6, 6.4):
        box("Cross", 0.9, 0.1, 0.12, M_DARK, 0, 0.7, z)
    box("Plate", 1.5, 0.06, 2.4, M_PLATE, 0, 1.02, 2.3)

    # Engine, ahead of the firewall, open at the sides so the block shows under the hood.
    box("Block", 0.78, 0.58, 1.15, M_ENGINE, 0, 1.12, 5.95, do_bevel=0.02)
    box("Valley", 0.48, 0.1, 0.85, M_ENGINE, 0, 1.46, 5.9)
    box("Valve", 0.22, 0.1, 0.7, M_CHROME, -0.28, 1.48, 5.85)
    box("Valve", 0.22, 0.1, 0.7, M_CHROME, 0.28, 1.48, 5.85)
    box("Pan", 0.62, 0.16, 0.85, M_DARK, 0, 0.74, 5.9)
    cylinder("Turbo", 0.13, 0.28, M_CHROME, 0.55, 1.2, 6.25, "z")
    cylinder("Intake", 0.1, 0.45, M_DARK, 0.15, 1.62, 5.7, "z")
    cylinder("Cleaner", 0.2, 0.22, M_CHROME, -0.15, 1.7, 5.55, "y")
    cylinder("Fan", 0.3, 0.08, M_DARK, 0, 1.2, 6.65, "z")
    box("Radiator", 1.15, 0.72, 0.1, M_DARK, 0, 1.22, 6.9)
    for i in range(5):
        box("Core", 0.9, 0.02, 0.04, M_CHROME, 0, 0.98 + i * 0.12, 6.96)

    # Transmission behind the engine, then the shaft back to the drive axles.
    cylinder("Bell", 0.26, 0.32, M_TRANS, 0, 0.95, 5.15, "z")
    box("Gearbox", 0.4, 0.36, 0.85, M_TRANS, 0, 0.78, 4.45, do_bevel=0.015)
    box("Pan", 0.32, 0.08, 0.5, M_DARK, 0, 0.56, 4.4)
    cylinder("Shaft", 0.055, 3.5, M_CHROME, 0, 0.62, 2.35, "z")
    cylinder("Diff", 0.28, 0.36, M_TRANS, 0, 0.48, 0.0, "x")
    cylinder("Axle", 0.07, 2.3, M_DARK, 0, 0.48, 0.65, "x")
    cylinder("Axle", 0.07, 2.3, M_DARK, 0, 0.48, -0.65, "x")

    hood_mesh()
    box("Cowl", 1.7, 0.28, 0.16, M_PAINT, 0, 2.2, 4.28, do_bevel=0.02)

    # Cabin and sleeper. The windshield is open glass, not a painted wall.
    box("Sleeper", 2.46, 1.85, 1.7, M_PAINT, 0, 2.28, 1.85, do_bevel=0.045)
    box("Cab", 2.42, 1.15, 1.35, M_PAINT, 0, 1.95, 3.45, do_bevel=0.04)
    box("Roof", 2.42, 0.1, 1.45, M_PAINT, 0, 3.22, 3.4, do_bevel=0.02)
    for s in (-1, 1):
        box("Pillar", 0.1, 1.05, 0.1, M_PAINT, s * 1.16, 2.7, 4.05)
        box("DoorGlass", 0.04, 0.62, 0.72, M_GLASS, s * 1.24, 2.55, 3.55)
        box("SleeperGlass", 0.04, 0.42, 0.7, M_GLASS, s * 1.26, 2.45, 1.85)
        box("Handle", 0.06, 0.04, 0.16, M_CHROME, s * 1.28, 1.9, 3.4)
        box("Arm", 0.08, 0.06, 0.42, M_DARK, s * 1.42, 2.85, 4.15)
        box("Arm", 0.28, 0.05, 0.06, M_DARK, s * 1.58, 2.85, 3.96)
        box("Mirror", 0.08, 0.36, 0.2, M_DARK, s * 1.7, 2.58, 3.96, do_bevel=0.01)
        box("MirrorGlass", 0.02, 0.26, 0.14, M_CHROME, s * 1.75, 2.58, 3.96)
        cylinder("Stack", 0.075, 2.15, M_CHROME, s * 1.32, 3.15, 2.55, "y")
        cylinder("Cap", 0.1, 0.08, M_DARK, s * 1.32, 4.22, 2.55, "y")
        box("Shield", 0.14, 0.9, 0.2, M_DARK, s * 1.18, 2.7, 2.55)
        cylinder("Tank", 0.3, 1.15, M_CHROME, s * 1.22, 0.98, 2.55, "z")
        box("Strap", 0.05, 0.64, 0.06, M_DARK, s * 1.22, 0.98, 2.15)
        box("Strap", 0.05, 0.64, 0.06, M_DARK, s * 1.22, 0.98, 2.95)
        box("Step", 0.32, 0.05, 0.42, M_PLATE, s * 1.15, 0.62, 3.35)
        box("Step", 0.28, 0.05, 0.36, M_CHROME, s * 1.15, 0.88, 3.38)
        box("RearFender", 0.55, 0.16, 1.7, M_PAINT, s * 1.15, 1.18, 0.0, do_bevel=0.02)
        fender(s * 1.22, 5.6)
        box("FrontSkin", 0.32, 0.1, 1.15, M_PAINT, s * 1.18, 1.22, 5.6)

    box("Windshield", 2.15, 1.05, 0.04, M_GLASS, 0, 2.72, 4.22, rot_x=-0.55)
    box("Visor", 2.2, 0.06, 0.32, M_PAINT, 0, 3.28, 4.15, do_bevel=0.01)
    for i in range(-2, 3):
        box("Marker", 0.12, 0.06, 0.06, M_AMBER, i * 0.4, 3.34, 4.28)

    # Nose: bumper, grille, lamps.
    box("Bumper", 2.25, 0.22, 0.22, M_CHROME, 0, 0.78, 7.28, do_bevel=0.02)
    box("Valance", 2.05, 0.12, 0.14, M_DARK, 0, 0.55, 7.22)
    box("GrilleBack", 1.05, 0.62, 0.05, M_DARK, 0, 1.48, 7.16)
    box("Frame", 1.15, 0.05, 0.06, M_CHROME, 0, 1.8, 7.2)
    box("Frame", 1.15, 0.05, 0.06, M_CHROME, 0, 1.16, 7.2)
    box("Frame", 0.06, 0.68, 0.06, M_CHROME, -0.55, 1.48, 7.2)
    box("Frame", 0.06, 0.68, 0.06, M_CHROME, 0.55, 1.48, 7.2)
    for i in range(7):
        box("Slat", 0.95, 0.025, 0.04, M_CHROME, 0, 1.24 + i * 0.085, 7.2)
    for s in (-1, 1):
        box("Bezel", 0.38, 0.2, 0.07, M_CHROME, s * 0.9, 1.3, 7.24, do_bevel=0.01)
        box("Head" + ("L" if s < 0 else "R"), 0.26, 0.12, 0.04, M_HEAD, s * 0.9, 1.3, 7.29)
        box("Turn", 0.14, 0.08, 0.04, M_AMBER, s * 1.16, 1.16, 7.22)
        box("Tail" + ("L" if s < 0 else "R"), 0.22, 0.12, 0.04, M_TAIL, s * 0.85, 1.05, -1.72)
        box("Mud", 0.5, 0.55, 0.04, M_DARK, s * 1.05, 0.55, -1.45)

    cylinder("Fifth", 0.55, 0.08, M_DARK, 0, 1.12, 0.35, "y")
    cylinder("King", 0.12, 0.06, M_CHROME, 0, 1.18, 0.35, "y")

    # Steer pivots and spinning hubs. Local X is the axle after export.
    for s, tag in ((-1, "L"), (1, "R")):
        steer = empty("Steer" + tag, s * 1.05, 0.52, 5.6)
        spin = empty("SpinF" + tag, s * 1.05, 0.52, 5.6, steer)
        wheel(spin, s * 1.05, 5.6)
    for z, axle in ((0.65, "A"), (-0.65, "B")):
        for s, tag in ((-1, "L"), (1, "R")):
            spin = empty("Spin" + axle + tag, s * 1.1, 0.52, z)
            wheel(spin, s * 0.93, z)
            wheel(spin, s * 1.27, z)


def export():
    import addon_utils
    addon_utils.enable("io_scene_gltf2")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=OUT,
        export_format="GLB",
        export_apply=True,
        export_yup=True,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
    )
    print("WROTE", OUT, os.path.getsize(OUT))


if __name__ == "__main__":
    build()
    export()
