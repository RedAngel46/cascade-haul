# Builds the Cascade Haul tractor and writes models/tractor.glb.
# Original procedural mesh. No brand grille, logo, or outside asset.
#
# Game space is Y-up, +Z forward, 1 unit = 1 m.
# Origin: ground under the middle of the drive axles.
# Blender is Z-up. The glTF exporter turns Blender -Y into glTF +Z.
# T() is the only conversion. Empties keep an identity rotation so that,
# after export, Spin*.rotation.x is the axle and Steer*.rotation.y is yaw.
import math
import os
import sys

import bmesh
import bpy

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "tractor.glb")
SHOTS = "/tmp"

bpy.ops.wm.read_factory_settings(use_empty=True)


def T(x, y, z):
    """Game (x, up, forward) to Blender (x, -forward, up)."""
    return (x, -z, y)


def G(co):
    """Blender world point back to game (x, up, forward)."""
    return (co.x, co.z, -co.y)


def material(name, color, rough, metal, alpha=1.0, emit=0.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    bsdf.inputs["Base Color"].default_value = (*color, 1)
    # Preview only. The game replaces paint, chrome, rim, glass and dark.
    if "Coat Weight" in bsdf.inputs and name == "paint":
        bsdf.inputs["Coat Weight"].default_value = 1.0
        if "Coat Roughness" in bsdf.inputs:
            bsdf.inputs["Coat Roughness"].default_value = 0.08
    if alpha < 1:
        bsdf.inputs["Alpha"].default_value = alpha
        for attr, value in (("blend_method", "BLEND"), ("surface_render_method", "BLENDED")):
            try:
                setattr(mat, attr, value)
            except Exception:
                pass
    if emit:
        key = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
        bsdf.inputs[key].default_value = (*color, 1)
        bsdf.inputs["Emission Strength"].default_value = emit
    return mat


M_PAINT = material("paint", (0.42, 0.045, 0.05), 0.32, 0.25)
M_CHROME = material("chrome", (0.78, 0.80, 0.82), 0.16, 1.0)
M_RIM = material("rim", (0.72, 0.74, 0.76), 0.22, 1.0)
M_GLASS = material("glass", (0.05, 0.08, 0.10), 0.04, 0.0, alpha=0.45)
M_DARK = material("dark", (0.07, 0.075, 0.08), 0.55, 0.25)
M_RUBBER = material("rubber", (0.02, 0.02, 0.02), 0.92, 0.0)
M_METAL = material("metal", (0.18, 0.19, 0.20), 0.42, 0.85)
M_HEAD = material("head", (1.0, 0.96, 0.82), 0.2, 0.0, emit=1.6)
M_TAIL = material("tail", (0.55, 0.02, 0.02), 0.3, 0.0, emit=0.7)
M_AMBER = material("amber", (0.85, 0.42, 0.04), 0.3, 0.0, emit=0.9)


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
    try:
        activate(ob)
        bpy.ops.object.shade_smooth()
    except Exception:
        pass


def harden(ob, level=0, bevel_w=0.0):
    """Bevel hard edges, subdivide the shells, then weighted normals. Applied."""
    activate(ob)
    if bevel_w > 0:
        mod = ob.modifiers.new("Bevel", "BEVEL")
        mod.width = bevel_w
        mod.segments = 3
        mod.limit_method = "ANGLE"
        if hasattr(mod, "angle_limit"):
            mod.angle_limit = math.radians(42)
        mod.harden_normals = True
        bpy.ops.object.modifier_apply(modifier=mod.name)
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


def loop_section(hw, yb, yt, rnd, crown=0.0, n_arc=3, n_edge=4):
    """Closed rounded section in game XY. Same point count for every station."""
    height = max(0.08, yt - yb)
    c = max(0.015, min(rnd, hw * 0.46, height * 0.46))
    pts = []

    def arc(cx, cy, a0, a1):
        for i in range(n_arc):
            a = a0 + (a1 - a0) * (i / n_arc)
            pts.append((cx + c * math.cos(a), cy + c * math.sin(a)))

    def edge(p0, p1, crown_amt=0.0):
        for i in range(n_edge):
            t = i / n_edge
            x = p0[0] + (p1[0] - p0[0]) * t
            y = p0[1] + (p1[1] - p0[1]) * t
            if crown_amt:
                y += crown_amt * math.sin(math.pi * t)
            pts.append((x, y))

    # CCW in XY, start at the bottom of the left corner.
    arc(-hw + c, yb + c, -math.pi / 2, -math.pi)
    edge((-hw, yb + c), (-hw, yt - c))
    arc(-hw + c, yt - c, math.pi, math.pi / 2)
    edge((-hw + c, yt), (hw - c, yt), crown)
    arc(hw - c, yt - c, math.pi / 2, 0.0)
    edge((hw, yt - c), (hw, yb + c))
    arc(hw - c, yb + c, 0.0, -math.pi / 2)
    edge((hw - c, yb), (-hw + c, yb))
    return pts


def loft(name, stations, mat, level=2, bevel_w=0.02):
    """stations: (z, hw, y_bottom, y_top, corner, crown) from rear to front."""
    loops = [loop_section(hw, yb, yt, rnd, crown) for _z, hw, yb, yt, rnd, crown in stations]
    n = len(loops[0])
    if any(len(loop) != n for loop in loops):
        raise RuntimeError(name + " section point counts differ")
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
    harden(ob, level, bevel_w)
    return ob


def loft_loops(name, loops, mat, level=2, bevel_w=0.0):
    """loops: list of (z, [(x, y), ...]) already closed, rear to front."""
    n = len(loops[0][1])
    bm = bmesh.new()
    rings = []
    for z, loop in loops:
        rings.append([bm.verts.new(T(x, y, z)) for x, y in loop])
    for i in range(len(rings) - 1):
        for k in range(n):
            k2 = (k + 1) % n
            bm.faces.new((rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = link_mesh(name, bm, mat)
    harden(ob, level, bevel_w)
    return ob


def box(name, w, h, d, mat, x, y, z, parent=None, bevel_w=0.0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=T(x, y, z))
    ob = bpy.context.active_object
    ob.name = name
    ob.scale = (w, d, h)
    apply_tf(ob, rot=False)
    ob.data.materials.append(mat)
    if bevel_w:
        harden(ob, 0, bevel_w)
    else:
        shade_smooth(ob)
    return parent_keep(ob, parent)


def cylinder(name, radius, length, mat, x, y, z, axis="y", parent=None, verts=20):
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


def empty(name, x, y, z, parent=None):
    ob = bpy.data.objects.new(name, None)
    ob.empty_display_type = "PLAIN_AXES"
    ob.empty_display_size = 0.12
    ob.location = T(x, y, z)
    bpy.context.collection.objects.link(ob)
    return parent_keep(ob, parent)


def quad(name, p0, p1, p2, p3, mat, uvs, parent=None):
    """One plane. Points are game-space, wound for the wanted normal. uvs match that order."""
    bm = bmesh.new()
    verts = [bm.verts.new(T(*p)) for p in (p0, p1, p2, p3)]
    face = bm.faces.new(verts)
    uv = bm.loops.layers.uv.new("UVMap")
    for loop, coord in zip(face.loops, uvs):
        loop[uv].uv = coord
    ob = link_mesh(name, bm, mat)
    return parent_keep(ob, parent)


def slab(name, p0, p1, p2, p3, normal, thick, mat):
    """Thin panel through four game-space corners, offset along a game normal."""
    nx, ny, nz = normal
    length = math.sqrt(nx * nx + ny * ny + nz * nz) or 1.0
    nx, ny, nz = nx / length, ny / length, nz / length
    h = thick * 0.5

    def shift(p, s):
        return (p[0] + nx * s, p[1] + ny * s, p[2] + nz * s)

    front = [shift(p, h) for p in (p0, p1, p2, p3)]
    back = [shift(p, -h) for p in (p0, p1, p2, p3)]
    bm = bmesh.new()
    vf = [bm.verts.new(T(*p)) for p in front]
    vb = [bm.verts.new(T(*p)) for p in back]
    bm.faces.new(vf)
    bm.faces.new(list(reversed(vb)))
    for i in range(4):
        j = (i + 1) % 4
        bm.faces.new((vf[i], vb[i], vb[j], vf[j]))
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = link_mesh(name, bm, mat)
    shade_smooth(ob)
    return ob


def fender_loops(side, stations):
    """stations: (z, y, x_outer, x_inner). Outer face hangs beside the tyre so the side view is an arch."""
    loops = []
    thick = 0.04
    for z, y, xo, xi in stations:
        xm = (xo + xi) * 0.5
        skirt = y - 0.48
        wall = xo - 0.045
        top = [
            (side * xo, skirt),
            (side * xo, y),
            (side * xm, y + 0.03),
            (side * xi, y - 0.02),
        ]
        bot = [
            (side * xi, y - 0.02 - thick),
            (side * xm, y + 0.03 - thick),
            (side * wall, y - thick),
            (side * wall, skirt + thick),
        ]
        loops.append((z, top + bot))
    return loops


def flat_fender(side, stations):
    """A thin sheet. stations are (z, y, x_outer, x_inner). No deep skirt, so it stays flat."""
    loops = []
    thick = 0.03
    for z, y, xo, xi in stations:
        xm = (xo + xi) * 0.5
        top = [
            (side * xo, y - 0.008),
            (side * xm, y + 0.01),
            (side * xi, y - 0.015),
        ]
        bot = [
            (side * xi, y - 0.015 - thick),
            (side * xm, y + 0.01 - thick),
            (side * xo, y - 0.008 - thick),
        ]
        loops.append((z, top + bot))
    return loops


def wheel(parent, x, z):
    """22.5 inch disc wheel. Tyre radius 0.52 sits on the ground (centre y = 0.52)."""
    y = 0.52
    side = 1 if x > 0 else -1
    profile = [
        (-0.140, 0.455),
        (-0.112, 0.498),
        (-0.082, 0.514),
        (-0.050, 0.519),
        (-0.028, 0.520),
        (-0.010, 0.502),
        (0.010, 0.520),
        (0.030, 0.502),
        (0.050, 0.520),
        (0.078, 0.518),
        (0.108, 0.508),
        (0.140, 0.468),
    ]
    segs = 22
    bm = bmesh.new()
    rings = []
    for i in range(segs):
        theta = math.tau * i / segs
        ring = []
        groove = i % 4 == 0
        for axial, radius in profile:
            r = radius
            if groove and radius >= 0.515:
                r = 0.504
            gy = y + r * math.cos(theta)
            gz = z + r * math.sin(theta)
            ring.append(bm.verts.new(T(x + axial, gy, gz)))
        rings.append(ring)
    n = len(profile)
    for i in range(segs):
        j = (i + 1) % segs
        for k in range(n - 1):
            bm.faces.new((rings[i][k], rings[j][k], rings[j][k + 1], rings[i][k + 1]))
    bm.normal_update()
    bm.faces.ensure_lookup_table()
    # Open tube: flip if the sample face points toward the axle.
    face = bm.faces[0]
    centre = face.calc_center_median()
    gx, gy, gz = G(centre)
    nx, ny, nz = G(centre + face.normal)
    if (ny - gy) * (gy - y) + (nz - gz) * (gz - z) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    tyre = link_mesh("Tire", bm, M_RUBBER)
    shade_smooth(tyre)
    parent_keep(tyre, parent)

    # Dished aluminium wheel. The lip is the outermost face. The hub and the
    # hand holes sit back from it, with the dark drum visible through the holes.
    # A solid cylinder here is what made the rim read as a flat white disc.
    face = side * 0.105
    dish = side * 0.035
    nseg = 28

    def ring_mesh(name, x_a, x_b, r_in, r_out, mat, segs=nseg):
        bm = bmesh.new()
        rings = []
        for axial, radius in ((x_a, r_in), (x_a, r_out), (x_b, r_out), (x_b, r_in)):
            ring = []
            for i in range(segs):
                a = math.tau * i / segs
                ring.append(bm.verts.new(T(x + axial, y + radius * math.cos(a), z + radius * math.sin(a))))
            rings.append(ring)
        for i in range(segs):
            j = (i + 1) % segs
            for k in range(4):
                k2 = (k + 1) % 4
                bm.faces.new((rings[k][i], rings[k][j], rings[k2][j], rings[k2][i]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        ob = link_mesh(name, bm, mat)
        shade_smooth(ob)
        return parent_keep(ob, parent)

    ring_mesh("Lip", face, face - side * 0.02, 0.30, 0.355, M_RIM)
    ring_mesh("Dish", face - side * 0.012, dish, 0.255, 0.305, M_RIM)
    cylinder("Drum", 0.27, 0.03, M_DARK, x + side * 0.005, y, z, "x", parent, 24)

    spokes = 6
    bm = bmesh.new()
    for i in range(spokes):
        a0 = math.tau * i / spokes + 0.15
        a1 = a0 + math.tau / spokes * 0.30
        quad_v = []
        for a, radius in ((a0, 0.145), (a1, 0.145), (a1, 0.25), (a0, 0.25)):
            quad_v.append((x + dish, y + radius * math.cos(a), z + radius * math.sin(a)))
        vf = [bm.verts.new(T(*p)) for p in quad_v]
        vb = [bm.verts.new(T(p[0] - side * 0.012, p[1], p[2])) for p in quad_v]
        if side > 0:
            bm.faces.new(list(reversed(vf)))
            bm.faces.new(vb)
        else:
            bm.faces.new(vf)
            bm.faces.new(list(reversed(vb)))
        for k in range(4):
            k2 = (k + 1) % 4
            bm.faces.new((vf[k], vf[k2], vb[k2], vb[k]))
    web = link_mesh("Web", bm, M_RIM)
    parent_keep(web, parent)

    cylinder("Hub", 0.105, 0.045, M_RIM, x + side * 0.055, y, z, "x", parent, 20)
    cylinder("Cap", 0.055, 0.02, M_CHROME, x + side * 0.082, y, z, "x", parent, 16)
    for i in range(10):
        a = math.tau * i / 10
        cylinder(
            "Lug", 0.022, 0.036, M_CHROME,
            x + side * 0.078, y + math.cos(a) * 0.145, z + math.sin(a) * 0.145,
            "x", parent, 8,
        )


def build():
    # Frame. Rails run from just behind the tandem to under the radiator.
    for s in (-1, 1):
        box("Rail", 0.12, 0.26, 7.60, M_DARK, s * 0.42, 0.68, 3.40)
    for z in (0.05, 2.0, 4.0, 6.90):
        box("Cross", 0.84, 0.08, 0.12, M_DARK, 0, 0.62, z)
    box("Deck", 1.15, 0.05, 1.15, M_DARK, 0, 1.02, 0.55)

    # Hardware under the hood. Hidden once the shell is on; visible through the grille.
    box("Block", 0.72, 0.48, 1.05, M_METAL, 0, 1.02, 5.70, bevel_w=0.02)
    cylinder("Turbo", 0.11, 0.24, M_CHROME, 0.42, 1.20, 6.15, "z", verts=12)
    box("Radiator", 0.95, 0.72, 0.08, M_DARK, 0, 1.26, 7.22)
    cylinder("Fan", 0.28, 0.06, M_DARK, 0, 1.26, 7.08, "z", verts=8)
    box("Gearbox", 0.38, 0.32, 0.7, M_METAL, 0, 0.72, 4.35, bevel_w=0.015)
    cylinder("Shaft", 0.05, 3.3, M_METAL, 0, 0.58, 2.15, "z", verts=10)
    cylinder("Diff", 0.26, 0.32, M_METAL, 0, 0.48, 0.0, "x", verts=16)
    cylinder("Axle", 0.07, 2.5, M_DARK, 0, 0.48, 0.65, "x", verts=12)
    cylinder("Axle", 0.07, 2.5, M_DARK, 0, 0.48, -0.65, "x", verts=12)
    box("Battery", 0.55, 0.32, 0.38, M_DARK, 0, 0.62, 3.55, bevel_w=0.012)
    for s in (-1, 1):
        cylinder("AirTank", 0.11, 0.7, M_METAL, s * 0.28, 0.42, 1.7, "z", verts=12)

    # One shell. The bottom stays up at the belt so the tanks and steps show from the side.
    # The roof itself rises to the 4.05 fairing and slopes down to the header.
    cab = [
        (0.55, 1.16, 1.42, 3.12, 0.18, 0.04),
        (0.72, 1.18, 1.38, 3.32, 0.16, 0.045),
        (1.45, 1.22, 1.40, 3.62, 0.14, 0.04),
        (2.15, 1.24, 1.42, 3.82, 0.12, 0.03),
        (2.75, 1.24, 1.48, 4.00, 0.11, 0.025),
        (3.25, 1.24, 1.52, 4.05, 0.10, 0.02),
        (3.65, 1.22, 1.50, 3.78, 0.10, 0.016),
        (3.92, 1.18, 1.48, 3.38, 0.10, 0.012),
        (4.08, 1.16, 1.46, 3.12, 0.10, 0.008),
    ]
    loft("Cab", cab, M_PAINT, level=2, bevel_w=0.018)

    # Long nose. The top stays near the door beltline and only drops at the grille.
    hood = [
        (3.90, 1.24, 1.22, 2.16, 0.10, 0.02),
        (4.15, 1.24, 1.18, 2.14, 0.10, 0.025),
        (4.80, 1.20, 1.14, 2.10, 0.09, 0.03),
        (5.50, 1.12, 1.10, 2.06, 0.08, 0.028),
        (6.20, 1.02, 1.06, 2.02, 0.07, 0.022),
        (6.80, 0.92, 1.00, 1.96, 0.06, 0.016),
        (7.25, 0.84, 0.92, 1.86, 0.05, 0.012),
        (7.50, 0.78, 0.82, 1.72, 0.045, 0.01),
    ]
    loft("Hood", hood, M_PAINT, level=2, bevel_w=0.016)

    # Outer lip is outside the rubber (front tyre ends at x=1.19, rear dual at x=1.41).
    front_arch = [
        (7.15, 1.18, 1.36, 0.66),
        (6.70, 1.28, 1.40, 0.70),
        (6.15, 1.36, 1.44, 0.74),
        (5.60, 1.40, 1.46, 0.76),
        (5.05, 1.30, 1.42, 0.74),
        (4.60, 1.18, 1.36, 0.70),
        (4.30, 1.12, 1.28, 0.66),
    ]
    # One flat sheet over both drive axles. A deep skirt here read as two round blobs.
    rear_sheet = [
        (-1.22, 1.10, 1.50, 0.84),
        (-0.85, 1.15, 1.52, 0.82),
        (-0.40, 1.14, 1.52, 0.82),
        (0.05, 1.13, 1.52, 0.82),
        (0.45, 1.14, 1.52, 0.82),
        (0.85, 1.15, 1.52, 0.82),
        (1.22, 1.10, 1.48, 0.86),
    ]
    for s in (-1, 1):
        loft_loops("Fender", fender_loops(s, front_arch), M_PAINT, level=2, bevel_w=0.0)
        loft_loops("Quarter", flat_fender(s, rear_sheet), M_PAINT, level=0, bevel_w=0.0)

    # Two-piece windscreen. Top sits back; bottom meets the cowl.
    # Normal points up and forward so the pane faces the road.
    glass_n = (0.0, 0.34, 0.94)
    for tag, x0, x1 in (("L", -1.12, -0.055), ("R", 0.055, 1.12)):
        slab(
            "Windshield" + tag,
            (x0, 2.10, 4.55), (x1, 2.10, 4.55), (x1, 3.02, 4.18), (x0, 3.02, 4.18),
            glass_n, 0.016, M_GLASS,
        )
    slab(
        "PillarC",
        (-0.045, 2.12, 4.52), (0.045, 2.12, 4.52), (0.045, 3.00, 4.20), (-0.045, 3.00, 4.20),
        glass_n, 0.04, M_DARK,
    )
    for s in (-1, 1):
        slab(
            "Pillar",
            (s * 1.10, 2.12, 4.52), (s * 1.18, 2.10, 4.54),
            (s * 1.18, 3.00, 4.20), (s * 1.10, 3.04, 4.18),
            glass_n, 0.045, M_DARK,
        )
        # Recessed side glass: inset just inside the shell, dark frame proud of it.
        box("DoorFrame", 0.03, 0.84, 0.98, M_DARK, s * 1.225, 2.32, 3.55)
        box("DoorGlass", 0.02, 0.72, 0.86, M_GLASS, s * 1.21, 2.34, 3.55)
        box("Handle", 0.045, 0.035, 0.16, M_CHROME, s * 1.28, 1.78, 3.72, bevel_w=0.008)
        box("SleeperFrame", 0.03, 0.40, 0.58, M_DARK, s * 1.225, 2.42, 1.65)
        box("SleeperGlass", 0.02, 0.30, 0.46, M_GLASS, s * 1.21, 2.42, 1.65)
        cylinder("Grab", 0.02, 0.85, M_CHROME, s * 1.28, 2.15, 2.85, "y", verts=8)

    slab(
        "Visor",
        (-1.15, 3.12, 4.62), (1.15, 3.12, 4.62), (1.15, 3.18, 4.28), (-1.15, 3.18, 4.28),
        (0.0, 0.85, 0.2), 0.035, M_DARK,
    )
    slab(
        "Deflector",
        (-0.36, 1.90, 6.95), (0.36, 1.90, 6.95), (0.30, 2.06, 6.62), (-0.30, 2.06, 6.62),
        (0.0, 0.55, 0.84), 0.012, M_DARK,
    )

    # Tall chrome grille on the nose. The bumper's front face is flush with it.
    box("GrilleBack", 0.70, 0.78, 0.03, M_DARK, 0, 1.26, 7.42)
    box("Surround", 0.78, 0.045, 0.04, M_CHROME, 0, 1.62, 7.52, bevel_w=0.008)
    box("Surround", 0.78, 0.045, 0.04, M_CHROME, 0, 0.90, 7.52, bevel_w=0.008)
    box("Surround", 0.04, 0.76, 0.04, M_CHROME, -0.38, 1.26, 7.52, bevel_w=0.008)
    box("Surround", 0.04, 0.76, 0.04, M_CHROME, 0.38, 1.26, 7.52, bevel_w=0.008)
    for i in range(9):
        box("Bar", 0.016, 0.66, 0.018, M_CHROME, -0.30 + i * 0.075, 1.26, 7.50)

    box("Bumper", 2.16, 0.14, 0.08, M_CHROME, 0, 0.68, 7.44, bevel_w=0.012)
    box("Valance", 1.90, 0.07, 0.05, M_DARK, 0, 0.54, 7.40, bevel_w=0.006)

    for s, tag in ((-1, "L"), (1, "R")):
        # Headlamps set into the front of the fender, just ahead of the arch.
        cylinder("Bucket", 0.11, 0.07, M_DARK, s * 1.02, 1.22, 6.72, "z", verts=16)
        cylinder("Bezel", 0.105, 0.03, M_CHROME, s * 1.02, 1.22, 6.82, "z", verts=16)
        cylinder("Head" + tag, 0.08, 0.025, M_HEAD, s * 1.02, 1.22, 6.88, "z", verts=16)
        box("Turn" + tag, 0.10, 0.045, 0.02, M_AMBER, s * 0.88, 0.68, 7.46)
        box("Tail" + tag, 0.16, 0.10, 0.04, M_TAIL, s * 0.95, 1.70, 0.48)

        # West-coast mirror. Glass is one plane, normal toward -Z, UV 0–1.
        head = empty("Mirror" + tag, s * 1.62, 2.35, 3.92)
        box("Arm", 0.04, 0.04, 0.55, M_DARK, s * 1.40, 2.72, 4.15, parent=head)
        box("Arm", 0.28, 0.04, 0.04, M_DARK, s * 1.55, 2.72, 3.92, parent=head)
        box("MirrorHead", 0.08, 0.46, 0.20, M_DARK, s * 1.62, 2.35, 3.96, parent=head, bevel_w=0.01)
        w, h = 0.16, 0.36
        cx, cy, cz = s * 1.62, 2.35, 3.86
        # BL, TL, TR, BR winds a game normal of -Z. UV covers the pane once.
        quad(
            "MirrorGlass" + tag,
            (cx - w / 2, cy - h / 2, cz),
            (cx - w / 2, cy + h / 2, cz),
            (cx + w / 2, cy + h / 2, cz),
            (cx + w / 2, cy - h / 2, cz),
            M_GLASS,
            ((0, 0), (0, 1), (1, 1), (1, 0)),
            head,
        )

        # Wiper pivot is the empty. The blade is a child, parked along the cowl.
        pivot = empty("Wiper" + tag, s * 0.42, 2.12, 4.48)
        box("WiperBlade", 0.025, 0.02, 0.52, M_DARK, s * 0.42 - s * 0.22, 2.16, 4.55, parent=pivot)

        # Stack stands beside the door, clear of the tank and the tandem fender.
        cylinder("Stack", 0.065, 2.15, M_CHROME, s * 1.42, 2.28, 4.15, "y", verts=12)
        box("HeatShield", 0.04, 0.85, 0.14, M_DARK, s * 1.32, 1.90, 4.15)
        cylinder("Exhaust" + tag, 0.085, 0.07, M_CHROME, s * 1.42, 3.42, 4.15, "y", verts=12)

        # Skirt runs up into the cab so the side view has no gap onto the frame.
        # The tank sits further out, so it still reads in front of the panel.
        box("Skirt", 0.05, 1.32, 3.08, M_PAINT, s * 1.26, 1.10, 2.82)
        box("Rub", 0.055, 0.05, 3.08, M_DARK, s * 1.29, 0.46, 2.82)
        cylinder("Tank", 0.30, 1.62, M_CHROME, s * 1.36, 0.78, 2.05, "z", verts=20)
        for tz in (1.50, 2.60):
            box("Strap", 0.02, 0.62, 0.05, M_DARK, s * 1.65, 0.78, tz)
        cylinder("Cap", 0.055, 0.03, M_CHROME, s * 1.68, 0.96, 2.05, "x", verts=10)
        box("Stringer", 0.035, 1.16, 0.045, M_METAL, s * 1.34, 0.96, 3.48)
        box("Step", 0.36, 0.032, 0.18, M_METAL, s * 1.46, 0.46, 3.40, bevel_w=0.006)
        box("Step", 0.32, 0.032, 0.16, M_CHROME, s * 1.44, 0.78, 3.48, bevel_w=0.006)
        box("Step", 0.28, 0.032, 0.15, M_CHROME, s * 1.42, 1.10, 3.56, bevel_w=0.006)
        box("Step", 0.24, 0.032, 0.14, M_CHROME, s * 1.40, 1.42, 3.64, bevel_w=0.006)
        box("Mudflap", 0.46, 0.62, 0.025, M_RUBBER, s * 1.12, 0.48, -1.22)
        cylinder("FlapBar", 0.02, 0.5, M_METAL, s * 1.12, 0.80, -1.22, "x", verts=8)
        cylinder("Horn", 0.04, 0.62, M_CHROME, s * 1.22, 3.22, 3.55, "z", verts=10)
        cylinder("Bell", 0.075, 0.10, M_CHROME, s * 1.22, 3.24, 3.90, "z", verts=12)

    for i, x in enumerate((-0.84, -0.42, 0.0, 0.42, 0.84)):
        cylinder("Marker%d" % (i + 1), 0.038, 0.03, M_AMBER, x, 4.08, 3.22, "z", verts=10)

    cylinder("Fifth", 0.48, 0.07, M_METAL, 0, 1.12, 0.35, "y", verts=20)
    cylinder("King", 0.09, 0.05, M_CHROME, 0, 1.18, 0.35, "y", verts=12)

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


def mesh_stats():
    tris = 0
    names = set()
    mats = set()
    mins = [1e9, 1e9, 1e9]
    maxs = [-1e9, -1e9, -1e9]
    for ob in bpy.data.objects:
        names.add(ob.name)
        if ob.type != "MESH":
            continue
        for slot in ob.material_slots:
            if slot.material:
                mats.add(slot.material.name)
        ob.data.calc_loop_triangles()
        tris += len(ob.data.loop_triangles)
        for corner in ob.bound_box:
            co = ob.matrix_world @ __import__("mathutils").Vector(corner)
            g = G(co)
            for i in range(3):
                mins[i] = min(mins[i], g[i])
                maxs[i] = max(maxs[i], g[i])
    return tris, names, mats, mins, maxs


def expect(names, key, where):
    ob = bpy.data.objects.get(key)
    if ob is None:
        raise SystemExit("missing " + key)
    got = G(ob.matrix_world.translation)
    for i in range(3):
        if abs(got[i] - where[i]) > 0.03:
            raise SystemExit("%s at %s, wanted %s" % (key, tuple(round(v, 3) for v in got), where))


def validate():
    tris, names, mats, mins, maxs = mesh_stats()
    print("TRIS", tris)
    print("BOUNDS", tuple(round(v, 3) for v in mins), tuple(round(v, 3) for v in maxs))
    print("MATS", sorted(mats))
    needed = [
        "HeadL", "HeadR", "TailL", "TailR", "SteerL", "SteerR",
        "SpinFL", "SpinFR", "SpinAL", "SpinAR", "SpinBL", "SpinBR",
        "MirrorL", "MirrorR", "MirrorGlassL", "MirrorGlassR",
        "WiperL", "WiperR", "ExhaustL", "ExhaustR",
    ]
    missing = [n for n in needed if n not in names]
    markers = [n for n in names if n.startswith("Marker")]
    if missing or len(markers) < 5:
        raise SystemExit("missing nodes %s markers %s" % (missing, markers))
    allowed = {"paint", "chrome", "rim", "glass", "dark", "rubber", "metal", "head", "tail", "amber"}
    extra = mats - allowed
    if extra:
        raise SystemExit("unexpected materials %s" % sorted(extra))
    if tris > 60000:
        raise SystemExit("triangle budget exceeded: %d" % tris)
    length = maxs[2] - mins[2]
    width = maxs[0] - mins[0]
    height = maxs[1]
    if not (6.8 <= length <= 9.2 and width <= 3.6 and 3.9 <= height <= 4.35):
        raise SystemExit("bounds look wrong L%.2f W%.2f H%.2f" % (length, width, height))
    expect(names, "SteerL", (-1.05, 0.52, 5.6))
    expect(names, "SteerR", (1.05, 0.52, 5.6))
    expect(names, "SpinAL", (-1.1, 0.52, 0.65))
    expect(names, "SpinBR", (1.1, 0.52, -0.65))
    expect(names, "Fifth", (0.0, 1.12, 0.35))
    # Mirror glass normal in game space should point backward (-Z).
    glass = bpy.data.objects["MirrorGlassL"]
    glass.data.calc_loop_triangles()
    tri = glass.data.loop_triangles[0]
    normal = glass.matrix_world.to_3x3() @ tri.normal
    game_n = (normal.x, normal.z, -normal.y)
    if game_n[2] > -0.8:
        raise SystemExit("MirrorGlassL normal is %s, wanted -Z" % (tuple(round(v, 3) for v in game_n),))
    return tris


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
    size = os.path.getsize(OUT)
    print("WROTE", OUT, size)
    if size > 3 * 1024 * 1024:
        raise SystemExit("file is over 3 MB: %d" % size)
    return size


def render_views():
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
        scene.cycles.device = "CPU"
        scene.cycles.samples = 32
        engine = "CYCLES"
    else:
        eevee = getattr(scene, "eevee", None)
        if eevee is not None and hasattr(eevee, "taa_render_samples"):
            eevee.taa_render_samples = 32
    print("RENDER", engine)
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.resolution_percentage = 100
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
    sun.rotation_euler = (math.radians(48), 0.1, math.radians(-35))
    bpy.context.collection.objects.link(sun)
    fill_data = bpy.data.lights.new("Fill", "SUN")
    fill_data.energy = 1.1
    fill = bpy.data.objects.new("Fill", fill_data)
    fill.rotation_euler = (math.radians(55), 0.0, math.radians(140))
    bpy.context.collection.objects.link(fill)

    bpy.ops.mesh.primitive_plane_add(size=1, location=T(0, 0, 3.2))
    ground = bpy.context.active_object
    ground.name = "PreviewGround"
    ground.scale = (24, 28, 1)
    apply_tf(ground)
    ground.data.materials.append(material("preview-ground", (0.22, 0.24, 0.23), 0.9, 0.0))

    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 38
    cam_data.clip_start = 0.05
    cam_data.clip_end = 80
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam

    from mathutils import Vector

    # Each view has its own target. The close-ups are preview only; export already ran.
    views = [
        ("tractor-front34", (5.8, 2.6, 12.4), (0.0, 1.7, 4.4)),
        ("tractor-side", (14.5, 1.9, 3.1), (0.0, 1.5, 3.1)),
        ("tractor-rear34", (-5.4, 2.6, -3.8), (0.0, 1.7, 2.2)),
        ("tractor-sideclose", (5.4, 1.15, 2.9), (1.2, 1.0, 2.9)),
        ("tractor-wheel", (2.55, 0.62, 0.95), (1.27, 0.52, 0.65)),
    ]
    for label, pos, target in views:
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
