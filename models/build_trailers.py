# Builds the Cascade Haul trailers and writes models/trailers.glb.
# Original procedural meshes. No brand unit, logo, or outside asset.
#
# Game space is Y-up, +Z toward the truck, 1 unit = 1 m.
# Each trailer's origin is the ground under its kingpin. The body runs toward -Z.
# Front face at z = +0.9, rear face at z = -15.2 (16.1 m). Box skin from y 1.35 to 4.25.
# Tandem axles at z = -11.0 and z = -12.3. Duals at x = ±0.93 and ±1.27.
# Blender is Z-up. T() is the only conversion. Spin empties keep an identity
# rotation so that, after export, Spin*.rotation.x is the axle.
import json
import math
import os
import re
import struct
import sys

import bmesh
import bpy

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "trailers.glb")
SHOTS = "/tmp"

FRONT = 0.9
REAR = FRONT - 16.1  # -15.2
AXLE_A = -11.0
AXLE_B = -12.3

bpy.ops.wm.read_factory_settings(use_empty=True)


def T(x, y, z):
    return (x, -z, y)


def G(co):
    return (co.x, co.z, -co.y)


def material(name, color, rough, metal, emit=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    if emit:
        key = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
        bsdf.inputs[key].default_value = (*color, 1)
        bsdf.inputs["Emission Strength"].default_value = emit
    return mat


M_PAINT = material("paint", (0.78, 0.79, 0.78), 0.38, 0.18)
M_LIVERY = material("Livery", (1.0, 1.0, 1.0), 0.52, 0.0)
M_CHROME = material("chrome", (0.78, 0.80, 0.82), 0.12, 1.0)
M_RIM = material("rim", (0.72, 0.74, 0.76), 0.22, 1.0)
M_DARK = material("dark", (0.08, 0.085, 0.09), 0.55, 0.2)
M_RUBBER = material("rubber", (0.02, 0.02, 0.02), 0.92, 0.0)
M_METAL = material("metal", (0.22, 0.23, 0.25), 0.4, 0.85)
M_TAIL = material("tail", (0.55, 0.02, 0.02), 0.3, 0.0, emit=0.7)
M_AMBER = material("amber", (0.85, 0.42, 0.04), 0.3, 0.0, emit=0.9)
M_WOOD = material("wood", (0.55, 0.36, 0.18), 0.78, 0.0)
M_STRAP = material("strap", (0.75, 0.55, 0.08), 0.45, 0.3)
M_LEAF = material("leaf", (0.16, 0.32, 0.14), 0.8, 0.0)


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


def shade_smooth(ob):
    for poly in ob.data.polygons:
        poly.use_smooth = True


def harden(ob, level=0):
    activate(ob)
    if level:
        mod = ob.modifiers.new("Subsurf", "SUBSURF")
        mod.levels = level
        mod.render_levels = level
        bpy.ops.object.modifier_apply(modifier=mod.name)
    shade_smooth(ob)
    try:
        mod = ob.modifiers.new("WN", "WEIGHTED_NORMAL")
        if hasattr(mod, "keep_sharp"):
            mod.keep_sharp = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
    except Exception as exc:
        print("weighted normal skipped", ob.name, exc)
        if ob.modifiers.get("WN"):
            ob.modifiers.remove(ob.modifiers["WN"])


def link_mesh(name, bm, mat):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.collection.objects.link(ob)
    me.materials.append(mat)
    return ob


def empty(name, x, y, z, parent=None):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_type = "PLAIN_AXES"
    ob.empty_display_size = 0.15
    ob.location = T(x, y, z)
    bpy.context.collection.objects.link(ob)
    if parent is None:
        return ob
    # A new empty's matrix stays at the origin until the view layer updates,
    # and parenting from that stale matrix would drop it on the kingpin.
    bpy.context.view_layer.update()
    kept = ob.matrix_world.copy()
    ob.parent = parent
    ob.matrix_world = kept
    return ob


def box(name, w, h, d, mat, x, y, z, parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1, location=T(x, y, z))
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = (w, d, h)
    apply_tf(ob, rot=False)
    ob.data.materials.append(mat)
    shade_smooth(ob)
    return parent_keep(ob, parent)


def cylinder(name, radius, length, mat, x, y, z, axis="y", parent=None, verts=16):
    bpy.ops.mesh.primitive_cylinder_add(radius=radius, depth=length, vertices=verts, location=T(x, y, z))
    ob = bpy.context.active_object
    ob.name = name
    if axis == "x":
        ob.rotation_euler = (0, math.pi / 2, 0)
    elif axis == "z":
        ob.rotation_euler = (math.pi / 2, 0, 0)
    apply_tf(ob, rot=True)
    ob.data.materials.append(mat)
    shade_smooth(ob)
    return parent_keep(ob, parent)


def loop_section(hw, yb, yt, rnd, crown):
    height = max(0.08, yt - yb)
    c = max(0.02, min(rnd, hw * 0.45, height * 0.45))
    pts = []

    def arc(cx, cy, a0, a1, n=3):
        for i in range(n):
            a = a0 + (a1 - a0) * (i / n)
            pts.append((cx + c * math.cos(a), cy + c * math.sin(a)))

    def edge(p0, p1, n=3, crown_amt=0.0):
        for i in range(n):
            t = i / n
            x = p0[0] + (p1[0] - p0[0]) * t
            y = p0[1] + (p1[1] - p0[1]) * t
            if crown_amt:
                y += crown_amt * math.sin(math.pi * t)
            pts.append((x, y))

    arc(-hw + c, yb + c, -math.pi / 2, -math.pi)
    edge((-hw, yb + c), (-hw, yt - c))
    arc(-hw + c, yt - c, math.pi, math.pi / 2)
    edge((-hw + c, yt), (hw - c, yt), crown_amt=crown)
    arc(hw - c, yt - c, math.pi / 2, 0.0)
    edge((hw, yt - c), (hw, yb + c))
    arc(hw - c, yb + c, 0.0, -math.pi / 2)
    edge((hw - c, yb), (-hw + c, yb))
    return pts


def loft(name, stations, mat, parent, level=1):
    loops = [loop_section(hw, yb, yt, rnd, crown) for _z, hw, yb, yt, rnd, crown in stations]
    n = len(loops[0])
    bm = bmesh.new()
    rings = []
    for (z, *_rest), loop in zip(stations, loops):
        rings.append([bm.verts.new(T(x, y, z)) for x, y in loop])
    for i in range(len(rings) - 1):
        for k in range(n):
            k2 = (k + 1) % n
            bm.faces.new((rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = link_mesh(name, bm, mat)
    harden(ob, level)
    return parent_keep(ob, parent)


def side_panel(name, x, y0, y1, z_rear, z_front, mat, parent):
    """One livery panel. Outer face UVs run 0–1 across the whole panel."""
    sign = 1 if x >= 0 else -1
    outer = x
    inner = x - sign * 0.012
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")

    def face(pts, uvs, flip=False):
        verts = [bm.verts.new(T(*p)) for p in pts]
        if flip:
            verts.reverse()
            uvs = list(reversed(uvs))
        f = bm.faces.new(verts)
        for loop, coord in zip(f.loops, uvs):
            loop[uv].uv = coord

    # Outer face, normal pointing outward. u = 0 at the rear, u = 1 at the front.
    if sign > 0:
        pts = [
            (outer, y0, z_front), (outer, y0, z_rear),
            (outer, y1, z_rear), (outer, y1, z_front),
        ]
        uvs = [(1, 0), (0, 0), (0, 1), (1, 1)]
    else:
        pts = [
            (outer, y0, z_rear), (outer, y0, z_front),
            (outer, y1, z_front), (outer, y1, z_rear),
        ]
        uvs = [(0, 0), (1, 0), (1, 1), (0, 1)]
    face(pts, uvs)
    inner_pts = [(inner, p[1], p[2]) for p in pts]
    face(inner_pts, uvs, flip=True)
    for i in range(4):
        j = (i + 1) % 4
        face((pts[i], pts[j], inner_pts[j], inner_pts[i]), [(0, 0), (1, 0), (1, 1), (0, 1)])
    ob = link_mesh(name, bm, mat)
    shade_smooth(ob)
    return parent_keep(ob, parent)


def wheel(parent, x, z):
    """22.5 inch disc. Radius 0.52 sits on the ground. Lip out, hub and holes set back."""
    y = 0.52
    side = 1 if x > 0 else -1
    profile = [
        (-0.13, 0.46), (-0.09, 0.51), (-0.04, 0.52), (-0.012, 0.505),
        (0.012, 0.52), (0.05, 0.515), (0.09, 0.50), (0.13, 0.46),
    ]
    segs = 14
    bm = bmesh.new()
    rings = []
    for i in range(segs):
        theta = math.tau * i / segs
        ring = []
        groove = i % 3 == 0
        for axial, radius in profile:
            r = 0.505 if groove and radius >= 0.515 else radius
            ring.append(bm.verts.new(T(
                x + axial, y + r * math.cos(theta), z + r * math.sin(theta)
            )))
        rings.append(ring)
    n = len(profile)
    for i in range(segs):
        j = (i + 1) % segs
        for k in range(n - 1):
            bm.faces.new((rings[i][k], rings[j][k], rings[j][k + 1], rings[i][k + 1]))
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    face = bm.faces[0]
    centre = face.calc_center_median()
    gx, gy, gz = G(centre)
    nx, ny, nz = G(centre + face.normal)
    if (ny - gy) * (gy - y) + (nz - gz) * (gz - z) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    tyre = link_mesh("Tire", bm, M_RUBBER)
    shade_smooth(tyre)
    parent_keep(tyre, parent)

    face_x = side * 0.10
    dish = side * 0.03
    nseg = 14

    def ring_mesh(mesh_name, x_a, x_b, r_in, r_out):
        bm = bmesh.new()
        rings = []
        for axial, radius in ((x_a, r_in), (x_a, r_out), (x_b, r_out), (x_b, r_in)):
            ring = []
            for i in range(nseg):
                a = math.tau * i / nseg
                ring.append(bm.verts.new(T(x + axial, y + radius * math.cos(a), z + radius * math.sin(a))))
            rings.append(ring)
        for i in range(nseg):
            j = (i + 1) % nseg
            for k in range(4):
                k2 = (k + 1) % 4
                bm.faces.new((rings[k][i], rings[k][j], rings[k2][j], rings[k2][i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        ob = link_mesh(mesh_name, bm, M_RIM)
        shade_smooth(ob)
        return parent_keep(ob, parent)

    ring_mesh("Lip", face_x, face_x - side * 0.018, 0.30, 0.35)
    ring_mesh("Dish", face_x - side * 0.01, dish, 0.24, 0.30)
    cylinder("Drum", 0.26, 0.03, M_DARK, x + side * 0.004, y, z, "x", parent, 12)
    spokes = 5
    bm = bmesh.new()
    for i in range(spokes):
        a0 = math.tau * i / spokes + 0.2
        a1 = a0 + math.tau / spokes * 0.32
        quad = []
        for a, radius in ((a0, 0.12), (a1, 0.12), (a1, 0.24), (a0, 0.24)):
            quad.append((x + dish, y + radius * math.cos(a), z + radius * math.sin(a)))
        vf = [bm.verts.new(T(*p)) for p in quad]
        vb = [bm.verts.new(T(p[0] - side * 0.01, p[1], p[2])) for p in quad]
        if side > 0:
            bm.faces.new(list(reversed(vf)))
            bm.faces.new(vb)
        else:
            bm.faces.new(vf)
            bm.faces.new(list(reversed(vb)))
        for k in range(4):
            k2 = (k + 1) % 4
            bm.faces.new((vf[k], vf[k2], vb[k2], vb[k]))
    parent_keep(link_mesh("Web", bm, M_RIM), parent)
    cylinder("Hub", 0.09, 0.04, M_RIM, x + side * 0.05, y, z, "x", parent, 12)
    cylinder("Cap", 0.045, 0.016, M_CHROME, x + side * 0.075, y, z, "x", parent, 10)
    for i in range(6):
        a = math.tau * i / 6
        cylinder(
            "Lug", 0.02, 0.03, M_CHROME,
            x + side * 0.07, y + math.cos(a) * 0.14, z + math.sin(a) * 0.14,
            "x", parent, 6,
        )


def chassis(root):
    """Frame, kingpin, landing gear, tandem, lamps and the rear guard. Shared by every trailer."""
    for s in (-1, 1):
        box("Rail", 0.1, 0.22, 15.4, M_DARK, s * 0.48, 0.95, -7.0, root)
    for z in (-0.4, -3.2, -6.5, -9.4, -13.6):
        box("Cross", 0.9, 0.08, 0.1, M_DARK, 0, 0.86, z, root)
    box("Plate", 0.72, 0.06, 0.72, M_METAL, 0, 1.16, 0.0, root)
    cylinder("Kingpin", 0.045, 0.08, M_CHROME, 0, 1.08, 0.0, "y", root, 12)

    gear = empty("LandingGear", 0, 0.9, -1.65, root)
    for s in (-1, 1):
        box("Leg", 0.1, 0.72, 0.1, M_METAL, s * 0.62, 0.78, -1.65, gear)
        box("Foot", 0.22, 0.04, 0.28, M_METAL, s * 0.62, 0.44, -1.65, gear)
    box("Brace", 1.2, 0.06, 0.06, M_METAL, 0, 0.95, -1.65, gear)
    box("Crank", 0.28, 0.03, 0.03, M_CHROME, 0.85, 0.7, -1.65, gear)

    for tag, z in (("A", AXLE_A), ("B", AXLE_B)):
        cylinder("Axle", 0.07, 2.7, M_DARK, 0, 0.48, z, "x", root, 10)
        for s, side in ((-1, "L"), (1, "R")):
            hub = empty("Spin%s%s" % (tag, side), s * 1.10, 0.52, z, root)
            wheel(hub, s * 0.93, z)
            wheel(hub, s * 1.27, z)

    # One flat sheet over both trailer axles. Outer edge stays outside the duals.
    for s in (-1, 1):
        box("Fender", 0.42, 0.04, 2.7, M_PAINT, s * 1.22, 1.12, -11.65, root)
        box("Mudflap", 0.42, 0.7, 0.025, M_RUBBER, s * 1.18, 0.62, -13.15, root)
        box("FlapBar", 0.46, 0.03, 0.03, M_METAL, s * 1.18, 0.98, -13.15, root)

    # Rear underride. Its face is just behind the body, not a prow.
    box("Guard", 2.35, 0.12, 0.08, M_METAL, 0, 0.5, REAR - 0.02, root)
    for s in (-1, 1):
        box("GuardPost", 0.08, 0.55, 0.06, M_METAL, s * 0.85, 0.78, REAR + 0.05, root)
        box("Tail%s" % ("L" if s < 0 else "R"), 0.16, 0.22, 0.04, M_TAIL, s * 1.12, 1.15, REAR - 0.03, root)
        box("Turn", 0.1, 0.08, 0.03, M_AMBER, s * 0.9, 1.15, REAR - 0.03, root)

    # Raised feet, so the gear is not dragging while the trailer is hitched.
    return gear


def markers(root, y, zs, xs=None):
    xs = xs or (-1.05, -0.52, 0.0, 0.52, 1.05)
    n = 1
    for z in zs:
        for x in xs:
            cylinder("Marker%d" % n, 0.035, 0.025, M_AMBER, x, y, z, "z", root, 8)
            n += 1
    for z in (-4.0, -8.5, -12.5):
        for s in (-1, 1):
            box("Marker%d" % n, 0.04, 0.06, 0.1, M_AMBER, s * 1.32, 2.15, z, root)
            n += 1


def van_body(root, reefer=False):
    # Support stations at each end keep the subdivision from doming the caps.
    shell = [
        (REAR, 1.30, 1.35, 4.16, 0.10, 0.09),
        (REAR + 0.06, 1.30, 1.35, 4.16, 0.10, 0.09),
        (FRONT - 0.06, 1.30, 1.35, 4.16, 0.10, 0.09),
        (FRONT, 1.30, 1.35, 4.16, 0.10, 0.09),
    ]
    loft("Shell", shell, M_PAINT, root, level=1)
    for s in (-1, 1):
        side_panel("Panel", s * 1.318, 1.62, 3.92, REAR + 0.18, FRONT - 0.22, M_LIVERY, root)
        # Skirt closes the frame between the landing gear and the tandem.
        box("Skirt", 0.04, 0.62, 7.6, M_PAINT, s * 1.24, 0.95, -6.3, root)
        box("Rub", 0.05, 0.06, 7.6, M_DARK, s * 1.26, 0.66, -6.3, root)

    # Rear swing doors, hinges on the outside, lock bars where the doors meet.
    for s, tag in ((-1, "L"), (1, "R")):
        box("Door" + tag, 1.22, 2.55, 0.045, M_PAINT, s * 0.63, 2.78, REAR - 0.04, root)
        for i, yy in enumerate((1.7, 2.75, 3.8)):
            cylinder("Hinge", 0.03, 0.12, M_METAL, s * 1.22, yy, REAR - 0.05, "y", root, 8)
        cylinder("Lock", 0.02, 2.3, M_CHROME, s * 0.12, 2.75, REAR - 0.08, "y", root, 8)
        box("Handle", 0.16, 0.04, 0.04, M_CHROME, s * 0.22, 1.85, REAR - 0.1, root)
    box("Seal", 0.04, 2.5, 0.02, M_DARK, 0, 2.78, REAR - 0.02, root)
    markers(root, 4.30, (FRONT - 0.08, REAR + 0.12))

    if reefer:
        # Generic condenser on the nose. No brand shape.
        box("Unit", 2.05, 1.5, 0.48, M_METAL, 0, 3.05, FRONT + 0.22, root)
        box("Grill", 1.7, 0.85, 0.02, M_DARK, 0, 3.15, FRONT + 0.47, root)
        for i in range(8):
            box("Fin", 0.02, 0.78, 0.015, M_METAL, -0.7 + i * 0.2, 3.15, FRONT + 0.49, root)
        for s in (-1, 1):
            cylinder("Fan", 0.22, 0.04, M_DARK, s * 0.48, 2.55, FRONT + 0.48, "z", root, 12)
        box("Tray", 1.4, 0.16, 0.35, M_DARK, 0, 2.2, FRONT + 0.12, root)


def flat_loads(root):
    lumber = empty("Load_Lumber", 0, 1.6, -7, root)
    for i, z in enumerate((-1.3, -4.9, -8.5, -12.1)):
        box("Bundle", 2.25, 1.05, 3.15, M_WOOD, 0, 2.12, z, lumber)
        box("End", 2.2, 0.98, 0.04, M_WOOD, 0, 2.12, z + 1.56, lumber)
        for sz in (z - 0.9, z + 0.9):
            box("Band", 2.32, 0.04, 0.06, M_STRAP, 0, 2.66, sz, lumber)
            box("Band", 0.04, 1.1, 0.06, M_STRAP, 1.14, 2.12, sz, lumber)
            box("Band", 0.04, 1.1, 0.06, M_STRAP, -1.14, 2.12, sz, lumber)

    steel = empty("Load_Steel", 0, 1.6, -7, root)
    for x in (-0.72, 0.0, 0.72):
        box("Beam", 0.38, 0.42, 13.4, M_METAL, x, 1.82, -7.0, steel)
        box("Flange", 0.5, 0.05, 13.4, M_CHROME, x, 2.04, -7.0, steel)
    for z in (-2.0, -5.5, -9.0, -12.5):
        box("Band", 2.3, 0.04, 0.07, M_STRAP, 0, 2.12, z, steel)

    trees = empty("Load_Trees", 0, 1.6, -7, root)
    for i, z in enumerate((-1.2, -3.0, -4.8, -6.6, -8.4, -10.2, -12.0)):
        for k, x in enumerate((-0.55, 0.55)):
            cylinder("Trunk", 0.07, 0.45, M_WOOD, x, 1.75, z, "y", trees, 6)
            bpy.ops.mesh.primitive_cone_add(
                radius1=0.42, radius2=0.02, depth=2.15, vertices=6,
                location=T(x + (0.12 if k else -0.08), 2.9, z),
            )
            cone = bpy.context.active_object
            cone.name = "Tree"
            apply_tf(cone)
            cone.data.materials.append(M_LEAF)
            shade_smooth(cone)
            parent_keep(cone, trees)
    for z in (-3.2, -7.4, -11.2):
        box("Band", 2.2, 0.04, 0.06, M_STRAP, 0, 3.5, z, trees)


def flatbed(root):
    box("Deck", 2.5, 0.1, 15.3, M_DARK, 0, 1.48, -7.05, root)
    for s in (-1, 1):
        box("RailSide", 0.08, 0.16, 15.2, M_METAL, s * 1.26, 1.58, -7.05, root)
        box("Skirt", 0.04, 0.42, 7.4, M_DARK, s * 1.22, 0.85, -6.2, root)
        for z in (-1.5, -4.5, -7.5, -10.5, -13.2):
            box("Pocket", 0.08, 0.22, 0.08, M_METAL, s * 1.28, 1.72, z, root)
    # Headboard, plus a small rear door on the bulkhead so the hardware is there.
    box("Head", 2.5, 1.15, 0.08, M_METAL, 0, 2.1, FRONT - 0.15, root)
    box("Bulk", 2.45, 0.7, 0.06, M_METAL, 0, 1.85, REAR + 0.08, root)
    box("Door", 0.7, 0.48, 0.04, M_DARK, 0.7, 1.55, REAR - 0.02, root)
    cylinder("Hinge", 0.025, 0.1, M_METAL, 1.02, 1.4, REAR - 0.02, "y", root, 8)
    cylinder("Hinge", 0.025, 0.1, M_METAL, 1.02, 1.7, REAR - 0.02, "y", root, 8)
    cylinder("Lock", 0.015, 0.4, M_CHROME, 0.45, 1.55, REAR - 0.05, "y", root, 8)
    markers(root, 2.72, (FRONT - 0.12,), xs=(-1.0, -0.5, 0.0, 0.5, 1.0))
    flat_loads(root)


def tanker(root):
    # Round tank. The caps put the nose at z = 0.9 and the tail at z = -15.2.
    radius = 1.05
    y = 2.28
    z_front = FRONT - radius
    z_rear = REAR + radius
    length = z_front - z_rear
    cylinder("Barrel", radius, length, M_CHROME, 0, y, (z_front + z_rear) * 0.5, "z", root, 28)
    for z, name in ((z_front, "Nose"), (z_rear, "EndCap")):
        bpy.ops.mesh.primitive_uv_sphere_add(radius=radius, segments=24, ring_count=12, location=T(0, y, z))
        cap = bpy.context.active_object
        cap.name = name
        cap.data.materials.append(M_CHROME)
        shade_smooth(cap)
        parent_keep(cap, root)
    # Walkway and rails along the top.
    box("Walk", 0.52, 0.04, 13.2, M_DARK, 0, y + radius + 0.02, -7.1, root)
    for s in (-1, 1):
        box("Hand", 0.03, 0.03, 13.0, M_METAL, s * 0.28, y + radius + 0.36, -7.1, root)
        for z in (-1.5, -4.5, -7.5, -10.5, -13.0):
            box("Post", 0.03, 0.34, 0.03, M_METAL, s * 0.28, y + radius + 0.18, z, root)
    for z in (-2.5, -7.2, -11.8):
        cylinder("Lid", 0.26, 0.06, M_METAL, 0, y + radius + 0.02, z, "y", root, 12)
    # Ladder at the back, from the frame up to the walkway.
    for s in (-0.12, 0.12):
        box("Rail", 0.03, 2.15, 0.03, M_METAL, 0.85 + s, 2.15, REAR + 0.15, root)
    for i in range(7):
        box("Rung", 0.28, 0.025, 0.025, M_METAL, 0.85, 1.2 + i * 0.28, REAR + 0.15, root)
    # Rear cabinet door.
    box("Cabinet", 0.85, 0.7, 0.18, M_METAL, -0.55, 1.55, REAR + 0.2, root)
    box("Door", 0.7, 0.55, 0.03, M_DARK, -0.55, 1.55, REAR + 0.08, root)
    cylinder("Hinge", 0.022, 0.1, M_METAL, -0.88, 1.35, REAR + 0.06, "y", root, 8)
    cylinder("Hinge", 0.022, 0.1, M_METAL, -0.88, 1.75, REAR + 0.06, "y", root, 8)
    cylinder("Lock", 0.015, 0.4, M_CHROME, -0.28, 1.55, REAR + 0.05, "y", root, 8)
    for s in (-1, 1):
        cylinder("Hose", 0.1, 8.2, M_DARK, s * 1.05, 1.25, -6.0, "z", root, 10)
        box("Skirt", 0.04, 0.28, 7.2, M_DARK, s * 1.18, 0.85, -6.2, root)
    markers(root, y + radius + 0.42, (FRONT - 0.3, REAR + 0.35), xs=(-0.7, -0.35, 0.0, 0.35, 0.7))


def build():
    box_root = empty("Box", 0, 0, 0)
    chassis(box_root)
    van_body(box_root, reefer=False)

    reefer = empty("Reefer", 0, 0, 0)
    chassis(reefer)
    van_body(reefer, reefer=True)

    bed = empty("Flatbed", 0, 0, 0)
    chassis(bed)
    flatbed(bed)

    tank = empty("Tanker", 0, 0, 0)
    chassis(tank)
    tanker(tank)
    return box_root, reefer, bed, tank


def descendants(root):
    out = []
    stack = list(root.children)
    while stack:
        ob = stack.pop()
        out.append(ob)
        stack.extend(ob.children)
    return out


def tri_count(ob):
    if ob.type != "MESH":
        return 0
    ob.data.calc_loop_triangles()
    return len(ob.data.loop_triangles)


def validate():
    roots = [bpy.data.objects[n] for n in ("Box", "Reefer", "Flatbed", "Tanker")]
    for root in roots:
        kids = descendants(root)
        names = {ob.name.split(".")[0] for ob in kids}
        names.add(root.name)
        tris = sum(tri_count(ob) for ob in kids)
        print("TRIS", root.name, tris)
        if tris > 25000:
            raise SystemExit("%s over triangle budget: %d" % (root.name, tris))
        for key in ("LandingGear", "SpinAL", "SpinAR", "SpinBL", "SpinBR", "TailL", "TailR"):
            if key not in names:
                raise SystemExit("%s missing %s" % (root.name, key))
        markers = [n for n in names if n.startswith("Marker")]
        if len(markers) < 5:
            raise SystemExit("%s markers %s" % (root.name, markers))
        if root.name in ("Box", "Reefer"):
            panels = [ob for ob in kids if ob.type == "MESH" and ob.data.materials and ob.data.materials[0] and ob.data.materials[0].name == "Livery"]
            if len(panels) < 2:
                raise SystemExit("%s livery panels %d" % (root.name, len(panels)))
            for panel in panels:
                uv = panel.data.uv_layers.active
                if uv is None:
                    raise SystemExit(panel.name + " has no uv")
                xs = [d.uv[0] for d in uv.data]
                ys = [d.uv[1] for d in uv.data]
                if min(xs) > 0.02 or max(xs) < 0.98 or min(ys) > 0.02 or max(ys) < 0.98:
                    raise SystemExit("%s uv span %s %s" % (panel.name, (min(xs), max(xs)), (min(ys), max(ys))))
        if root.name == "Flatbed":
            for key in ("Load_Lumber", "Load_Steel", "Load_Trees"):
                if key not in names:
                    raise SystemExit("flatbed missing " + key)
    # Axle spots on the first trailer. The others share the same chassis.
    for key, where in (
        ("SpinAL", (-1.10, 0.52, AXLE_A)),
        ("SpinBR", (1.10, 0.52, AXLE_B)),
        ("LandingGear", (0.0, 0.9, -1.65)),
    ):
        ob = bpy.data.objects[key]
        got = G(ob.matrix_world.translation)
        for i in range(3):
            if abs(got[i] - where[i]) > 0.03:
                raise SystemExit("%s at %s wanted %s" % (key, tuple(round(v, 3) for v in got), where))
    print("VALIDATE OK")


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
    # Blender unique-ifies object names. glTF allows the same name under different parents.
    data = open(OUT, "rb").read()
    if data[:4] != b"glTF":
        raise SystemExit("not a glb")
    chunk_len = struct.unpack_from("<I", data, 12)[0]
    chunk_type = data[16:20]
    if chunk_type != b"JSON":
        raise SystemExit("glb json chunk missing")
    gltf = json.loads(data[20:20 + chunk_len])
    pat = re.compile(r"^(LandingGear|SpinAL|SpinAR|SpinBL|SpinBR|TailL|TailR|Marker\d+)\.\d+$")
    for node in gltf.get("nodes", []):
        name = node.get("name", "")
        match = pat.match(name)
        if match:
            node["name"] = match.group(1)
    raw = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    raw += b" " * ((4 - len(raw) % 4) % 4)
    rest = data[20 + chunk_len:]
    out = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(raw) + len(rest))
    out += struct.pack("<II", len(raw), 0x4E4F534A)
    out += raw + rest
    open(OUT, "wb").write(out)
    size = os.path.getsize(OUT)
    print("WROTE", OUT, size)
    if size > 3 * 1024 * 1024:
        raise SystemExit("file is over 3 MB: %d" % size)
    return size


def hide_all(roots, show):
    for root in roots:
        hidden = root is not show
        root.hide_render = hidden
        for ob in descendants(root):
            ob.hide_render = hidden


def render_views():
    roots = [bpy.data.objects[n] for n in ("Box", "Reefer", "Flatbed", "Tanker")]
    scene = bpy.context.scene
    engine = None
    for candidate in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = candidate
            engine = candidate
            break
        except Exception:
            continue
    if engine is None:
        scene.render.engine = "CYCLES"
        scene.cycles.samples = 24
        engine = "CYCLES"
    else:
        eevee = getattr(scene, "eevee", None)
        if eevee is not None and hasattr(eevee, "taa_render_samples"):
            eevee.taa_render_samples = 24
    print("RENDER", engine)
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    world = bpy.data.worlds.new("Preview")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.62, 0.68, 0.74, 1)
    bg.inputs[1].default_value = 0.85
    sun_data = bpy.data.lights.new("Sun", "SUN")
    sun_data.energy = 3.2
    sun = bpy.data.objects.new("Sun", sun_data)
    sun.rotation_euler = (math.radians(50), 0.1, math.radians(-32))
    bpy.context.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=1, location=T(0, 0, -7))
    ground = bpy.context.active_object
    ground.name = "PreviewGround"
    ground.scale = (40, 50, 1)
    apply_tf(ground)
    ground.data.materials.append(material("preview-ground", (0.22, 0.24, 0.23), 0.9, 0.0))

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 36
    cam_data.clip_start = 0.05
    cam_data.clip_end = 80
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam
    from mathutils import Vector

    shots = [
        ("Box", "trailer-box-side", (24.0, 3.1, -7.1), (0.0, 2.2, -7.1)),
        ("Box", "trailer-box-rear", (9.0, 3.4, -26.0), (0.0, 2.2, -10.0)),
        ("Reefer", "trailer-reefer-front", (8.0, 3.2, 8.5), (0.0, 2.6, -2.0)),
        ("Flatbed", "trailer-flatbed-side", (26.0, 3.4, -7.0), (0.0, 2.0, -7.0)),
        ("Tanker", "trailer-tanker-side", (24.0, 3.0, -7.1), (0.0, 2.2, -7.1)),
        ("Tanker", "trailer-wheel", (3.3, 0.7, -10.6), (1.27, 0.52, -11.0)),
    ]
    by_name = {r.name: r for r in roots}
    for which, label, pos, target in shots:
        hide_all(roots, by_name[which])
        if which == "Flatbed":
            for ob in descendants(by_name["Flatbed"]):
                if ob.name.split(".")[0] in ("Load_Steel", "Load_Trees"):
                    ob.hide_render = True
                    for child in descendants(ob):
                        child.hide_render = True
        cam.location = T(*pos)
        tgt = Vector(T(*target))
        cam.rotation_euler = (tgt - Vector(cam.location)).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(SHOTS, label + ".png")
        bpy.ops.render.render(write_still=True)
        print("SHOT", scene.render.filepath)


if __name__ == "__main__":
    build()
    validate()
    export()
    try:
        render_views()
    except Exception as exc:
        print("RENDER FAILED", exc)
        sys.exit(0)
