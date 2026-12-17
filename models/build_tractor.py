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
    # A new empty's matrix stays at the origin until the view layer updates.
    bpy.context.view_layer.update()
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
    """11R22.5. Overall radius 0.52, so the tyre sits on the ground (centre y = 0.52).
    The bead is near the 22.5 inch rim (radius ~0.29). A thin ring here is what
    made the wheel look like a small disc."""
    y = 0.52
    side = 1 if x > 0 else -1
    profile = [
        (-0.145, 0.300),
        (-0.128, 0.345),
        (-0.100, 0.430),
        (-0.062, 0.505),
        (-0.038, 0.520),
        (-0.018, 0.500),
        (0.000, 0.520),
        (0.018, 0.500),
        (0.038, 0.520),
        (0.062, 0.505),
        (0.100, 0.430),
        (0.128, 0.345),
        (0.145, 0.300),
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

    # Flange sits in the bead. The sidewall bulges out past it to 0.52.
    ring_mesh("Lip", face, face - side * 0.016, 0.255, 0.318, M_RIM)
    ring_mesh("Dish", face - side * 0.012, dish, 0.145, 0.262, M_RIM)
    cylinder("Drum", 0.16, 0.028, M_DARK, x + side * 0.004, y, z, "x", parent, 24)

    spokes = 6
    bm = bmesh.new()
    for i in range(spokes):
        a0 = math.tau * i / spokes + 0.15
        a1 = a0 + math.tau / spokes * 0.30
        quad_v = []
        for a, radius in ((a0, 0.095), (a1, 0.095), (a1, 0.22), (a0, 0.22)):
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

    cylinder("Hub", 0.072, 0.04, M_RIM, x + side * 0.048, y, z, "x", parent, 16)
    cylinder("Cap", 0.038, 0.016, M_CHROME, x + side * 0.072, y, z, "x", parent, 12)
    for i in range(8):
        a = math.tau * i / 8
        cylinder(
            "Lug", 0.016, 0.028, M_CHROME,
            x + side * 0.068, y + math.cos(a) * 0.105, z + math.sin(a) * 0.105,
            "x", parent, 6,
        )


def build():
    # Frame. Rails run from just behind the tandem to under the radiator.
    for s in (-1, 1):
        # Ends under the bumper. A longer rail stuck out past the grille.
        box("Rail", 0.12, 0.26, 6.9, M_DARK, s * 0.42, 0.68, 2.70)
    for z in (0.05, 2.0, 4.0, 6.05):
        box("Cross", 0.84, 0.08, 0.12, M_DARK, 0, 0.62, z)
    box("Deck", 1.15, 0.05, 1.15, M_DARK, 0, 1.02, 0.55)

    # Hardware under the hood. Hidden once the shell is on; visible through the grille.
    box("Block", 0.68, 0.42, 0.95, M_METAL, 0, 0.98, 5.35, bevel_w=0.02)
    cylinder("Turbo", 0.10, 0.22, M_CHROME, 0.38, 1.12, 5.85, "z", verts=12)
    box("Radiator", 0.72, 0.55, 0.06, M_DARK, 0, 1.08, 6.36)
    cylinder("Fan", 0.24, 0.05, M_DARK, 0, 1.08, 6.22, "z", verts=8)
    box("Gearbox", 0.38, 0.32, 0.7, M_METAL, 0, 0.72, 4.35, bevel_w=0.015)
    cylinder("Shaft", 0.05, 3.3, M_METAL, 0, 0.58, 2.15, "z", verts=10)
    cylinder("Diff", 0.26, 0.32, M_METAL, 0, 0.48, 0.0, "x", verts=16)
    cylinder("Axle", 0.07, 2.5, M_DARK, 0, 0.48, 0.65, "x", verts=12)
    cylinder("Axle", 0.07, 2.5, M_DARK, 0, 0.48, -0.65, "x", verts=12)
    box("Battery", 0.55, 0.32, 0.38, M_DARK, 0, 0.62, 3.55, bevel_w=0.012)
    for s in (-1, 1):
        cylinder("AirTank", 0.11, 0.7, M_METAL, s * 0.28, 0.42, 1.7, "z", verts=12)

    # Two shells so the sleeper stays a flat raised roof instead of one dome.
    # No subdivision: a bevel is enough, and a subsurf melted the roof step.
    sleeper = [
        (-0.28, 1.16, 1.42, 3.05, 0.04, 0.0),
        (0.15, 1.20, 1.36, 3.88, 0.035, 0.008),
        (1.15, 1.20, 1.34, 3.98, 0.03, 0.01),
        (1.95, 1.20, 1.34, 3.96, 0.03, 0.006),
        (2.22, 1.20, 1.36, 3.55, 0.03, 0.0),
        (2.40, 1.20, 1.36, 3.15, 0.03, 0.0),
    ]
    loft("Sleeper", sleeper, M_PAINT, level=0, bevel_w=0.02)
    cab = [
        (2.15, 1.20, 1.36, 3.12, 0.03, 0.0),
        (3.15, 1.22, 1.32, 3.14, 0.03, 0.0),
        (3.65, 1.16, 1.38, 2.82, 0.035, 0.0),
        (4.10, 1.08, 1.46, 2.28, 0.04, 0.0),
    ]
    loft("Cab", cab, M_PAINT, level=0, bevel_w=0.02)

    # Hood meets the windshield bottom (y=1.78, z=4.22) and stays under it.
    # The old rear station at z=3.7, y=2.2 came through the glass and hid the dash.
    hood = [
        (4.04, 1.06, 1.22, 1.58, 0.022, 0.0),
        (4.22, 1.02, 1.16, 1.70, 0.024, 0.0),
        (4.75, 0.98, 1.06, 1.66, 0.026, 0.004),
        (5.30, 0.90, 1.00, 1.58, 0.024, 0.002),
        (5.85, 0.82, 0.92, 1.50, 0.022, 0.0),
        (6.25, 0.72, 0.84, 1.42, 0.02, 0.0),
        (6.50, 0.62, 0.76, 1.36, 0.02, 0.0),
    ]
    loft("Hood", hood, M_PAINT, level=0, bevel_w=0.018)

    # Fender lip just clears the rubber. Front tyre outer face is about x=1.20,
    # rear dual about x=1.42. A wider arch is what made the wheels look small.
    front_arch = [
        (6.48, 1.02, 1.24, 0.62),
        (6.10, 1.12, 1.30, 0.64),
        (5.60, 1.18, 1.34, 0.60),
        (5.10, 1.10, 1.28, 0.64),
        (4.55, 1.00, 1.18, 0.70),
    ]
    # One flat sheet over both drive axles.
    rear_sheet = [
        (-1.05, 1.06, 1.46, 0.78),
        (-0.70, 1.10, 1.48, 0.76),
        (-0.30, 1.09, 1.48, 0.76),
        (0.10, 1.08, 1.48, 0.76),
        (0.50, 1.09, 1.48, 0.76),
        (0.85, 1.10, 1.48, 0.76),
        (1.15, 1.06, 1.44, 0.78),
    ]
    for s in (-1, 1):
        loft_loops("Fender", fender_loops(s, front_arch), M_PAINT, level=1, bevel_w=0.0)
        loft_loops("Quarter", flat_fender(s, rear_sheet), M_PAINT, level=0, bevel_w=0.0)

    # Two-piece windscreen, fairly upright, sitting on the cowl.
    glass_n = (0.0, 0.22, 0.98)
    for tag, x0, x1 in (("L", -1.02, -0.05), ("R", 0.05, 1.02)):
        slab(
            "Windshield" + tag,
            (x0, 1.78, 4.22), (x1, 1.78, 4.22), (x1, 2.82, 4.02), (x0, 2.82, 4.02),
            glass_n, 0.016, M_GLASS,
        )
    slab(
        "PillarC",
        (-0.04, 1.80, 4.20), (0.04, 1.80, 4.20), (0.04, 2.80, 4.02), (-0.04, 2.80, 4.02),
        glass_n, 0.035, M_DARK,
    )
    for s in (-1, 1):
        slab(
            "Pillar",
            (s * 1.00, 1.80, 4.20), (s * 1.08, 1.78, 4.22),
            (s * 1.08, 2.80, 4.04), (s * 1.00, 2.84, 4.02),
            glass_n, 0.04, M_DARK,
        )
        # Door: a shut line, a frame, and glass on the flat side of the cab.
        box("Shut", 0.012, 1.35, 0.018, M_DARK, s * 1.235, 2.15, 2.88)
        box("Shut", 0.012, 1.35, 0.018, M_DARK, s * 1.235, 2.15, 4.02)
        box("DoorFrame", 0.02, 0.95, 0.92, M_DARK, s * 1.24, 2.28, 3.45)
        box("DoorGlass", 0.015, 0.78, 0.72, M_GLASS, s * 1.228, 2.32, 3.42)
        box("Handle", 0.04, 0.03, 0.16, M_CHROME, s * 1.26, 1.72, 3.85, bevel_w=0.006)
        box("SleeperFrame", 0.02, 0.36, 0.52, M_DARK, s * 1.23, 2.35, 1.35)
        box("SleeperGlass", 0.015, 0.26, 0.40, M_GLASS, s * 1.22, 2.35, 1.35)
        cylinder("Grab", 0.018, 0.72, M_CHROME, s * 1.27, 1.85, 2.95, "y", verts=8)

    slab(
        "Visor",
        (-1.05, 2.92, 4.28), (1.05, 2.92, 4.28), (1.05, 2.98, 4.02), (-1.05, 2.98, 4.02),
        (0.0, 0.9, 0.15), 0.03, M_DARK,
    )
    slab(
        "Deflector",
        (-0.32, 1.55, 6.05), (0.32, 1.55, 6.05), (0.26, 1.70, 5.78), (-0.26, 1.70, 5.78),
        (0.0, 0.6, 0.8), 0.012, M_DARK,
    )

    # Plain rectangular grille. No badge. Bumper face is flush with the surround.
    box("GrilleBack", 0.62, 0.70, 0.03, M_DARK, 0, 1.12, 6.46)
    box("Surround", 0.70, 0.04, 0.035, M_CHROME, 0, 1.44, 6.54, bevel_w=0.006)
    box("Surround", 0.70, 0.04, 0.035, M_CHROME, 0, 0.80, 6.54, bevel_w=0.006)
    box("Surround", 0.035, 0.68, 0.035, M_CHROME, -0.33, 1.12, 6.54, bevel_w=0.006)
    box("Surround", 0.035, 0.68, 0.035, M_CHROME, 0.33, 1.12, 6.54, bevel_w=0.006)
    for i in range(7):
        box("Bar", 0.014, 0.58, 0.016, M_CHROME, -0.24 + i * 0.08, 1.12, 6.52)

    box("Bumper", 2.05, 0.16, 0.08, M_CHROME, 0, 0.58, 6.56, bevel_w=0.01)
    box("Valance", 1.70, 0.06, 0.05, M_DARK, 0, 0.42, 6.52, bevel_w=0.004)

    for s, tag in ((-1, "L"), (1, "R")):
        # Lamps in the front of the fender, just ahead of the steer tyre.
        cylinder("Bucket", 0.11, 0.06, M_DARK, s * 0.95, 1.08, 6.28, "z", verts=16)
        cylinder("Bezel", 0.10, 0.025, M_CHROME, s * 0.95, 1.08, 6.36, "z", verts=16)
        cylinder("Head" + tag, 0.075, 0.02, M_HEAD, s * 0.95, 1.08, 6.42, "z", verts=16)
        box("Turn" + tag, 0.16, 0.05, 0.02, M_AMBER, s * 0.72, 0.58, 6.58)
        box("Tail" + tag, 0.18, 0.10, 0.03, M_TAIL, s * 0.85, 1.55, -0.32)

        # Mirror just outside the cab, not a long way past the tyres.
        head = empty("Mirror" + tag, s * 1.48, 2.15, 3.85)
        box("Arm", 0.035, 0.035, 0.42, M_DARK, s * 1.32, 2.55, 4.05, parent=head)
        box("Arm", 0.22, 0.035, 0.035, M_DARK, s * 1.42, 2.55, 3.85, parent=head)
        box("MirrorHead", 0.07, 0.42, 0.18, M_DARK, s * 1.48, 2.15, 3.88, parent=head, bevel_w=0.008)
        w, h = 0.14, 0.32
        cx, cy, cz = s * 1.48, 2.15, 3.78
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

        pivot = empty("Wiper" + tag, s * 0.38, 1.82, 4.16)
        box("WiperBlade", 0.02, 0.016, 0.48, M_DARK, s * 0.38 - s * 0.2, 1.86, 4.22, parent=pivot)

        # Stack beside the sleeper, below the fairing.
        cylinder("Stack", 0.055, 1.85, M_CHROME, s * 1.32, 2.15, 2.15, "y", verts=12)
        box("HeatShield", 0.03, 0.7, 0.12, M_DARK, s * 1.24, 1.85, 2.15)
        cylinder("Exhaust" + tag, 0.075, 0.06, M_CHROME, s * 1.32, 3.12, 2.15, "y", verts=12)

        # Low skirt. The tank and the steps stay visible beside it.
        box("Skirt", 0.04, 0.48, 1.7, M_PAINT, s * 1.16, 0.78, 2.35)
        box("Rub", 0.045, 0.04, 1.7, M_DARK, s * 1.19, 0.52, 2.35)
        cylinder("Tank", 0.22, 1.15, M_CHROME, s * 0.98, 0.78, 2.15, "z", verts=16)
        for tz in (1.75, 2.55):
            box("Strap", 0.015, 0.46, 0.04, M_DARK, s * 1.20, 0.78, tz)
        cylinder("Cap", 0.04, 0.025, M_CHROME, s * 1.22, 0.92, 2.15, "x", verts=8)
        box("Stringer", 0.03, 0.85, 0.04, M_METAL, s * 1.22, 0.85, 3.35)
        box("Step", 0.28, 0.028, 0.16, M_METAL, s * 1.28, 0.48, 3.25, bevel_w=0.004)
        box("Step", 0.24, 0.028, 0.14, M_CHROME, s * 1.26, 0.78, 3.35, bevel_w=0.004)
        box("Step", 0.22, 0.028, 0.13, M_CHROME, s * 1.24, 1.08, 3.45, bevel_w=0.004)
        box("Mudflap", 0.42, 0.55, 0.02, M_RUBBER, s * 1.15, 0.42, -1.15)
        cylinder("FlapBar", 0.016, 0.44, M_METAL, s * 1.15, 0.70, -1.15, "x", verts=8)
        cylinder("Horn", 0.035, 0.55, M_CHROME, s * 0.55, 3.22, 2.85, "z", verts=10)
        cylinder("Bell", 0.065, 0.08, M_CHROME, s * 0.55, 3.24, 3.16, "z", verts=12)

    for i, x in enumerate((-0.7, -0.35, 0.0, 0.35, 0.7)):
        cylinder("Marker%d" % (i + 1), 0.035, 0.025, M_AMBER, x, 4.06, 1.55, "z", verts=8)

    cylinder("Fifth", 0.42, 0.06, M_METAL, 0, 1.12, 0.35, "y", verts=20)
    cylinder("King", 0.08, 0.04, M_CHROME, 0, 1.18, 0.35, "y", verts=12)

    # Steer pivots and spinning hubs. Local X is the axle after export.
    # Spots stay put: front axle z=5.6, drive axles z=±0.65 (1.3 m apart).
    for s, tag in ((-1, "L"), (1, "R")):
        steer = empty("Steer" + tag, s * 1.05, 0.52, 5.6)
        spin = empty("SpinF" + tag, s * 1.05, 0.52, 5.6, steer)
        wheel(spin, s * 1.05, 5.6)
    for z, axle in ((0.65, "A"), (-0.65, "B")):
        for s, tag in ((-1, "L"), (1, "R")):
            spin = empty("Spin" + axle + tag, s * 1.1, 0.52, z)
            wheel(spin, s * 0.93, z)
            wheel(spin, s * 1.27, z)
    interior()


def interior():
    """Cab contents under one empty. The game hides its old boxes and uses this."""
    root = empty("Interior", 0, 0, 0)
    box("Dash", 1.85, 0.26, 0.32, M_DARK, 0.05, 1.58, 3.82, parent=root, bevel_w=0.008)
    box("DashPad", 1.65, 0.035, 0.18, M_DARK, 0.05, 1.72, 3.96, parent=root)
    # Faces the driver (normal toward -Z). UV fills the cluster once.
    quad(
        "Gauges",
        (0.28, 1.74, 3.98),
        (0.28, 1.96, 3.90),
        (0.84, 1.96, 3.90),
        (0.84, 1.74, 3.98),
        M_DARK,
        ((0, 0), (0, 1), (1, 1), (1, 0)),
        root,
    )
    hub = empty("SteeringWheel", 0.55, 2.05, 3.72, root)
    bpy.ops.mesh.primitive_torus_add(
        major_radius=0.19,
        minor_radius=0.016,
        major_segments=22,
        minor_segments=8,
        location=T(0.55, 2.05, 3.72),
    )
    rim = bpy.context.active_object
    rim.name = "WheelRim"
    rim.rotation_euler = (math.pi / 2, 0, 0)
    apply_tf(rim, rot=True)
    rim.data.materials.append(M_DARK)
    shade_smooth(rim)
    parent_keep(rim, hub)
    box("Spoke", 0.32, 0.018, 0.012, M_DARK, 0.55, 2.05, 3.72, parent=hub)
    box("Spoke", 0.018, 0.26, 0.012, M_DARK, 0.55, 1.98, 3.72, parent=hub)
    cylinder("Column", 0.032, 0.38, M_DARK, 0.55, 1.78, 3.82, "y", parent=root, verts=8)
    cylinder("Shifter", 0.016, 0.32, M_DARK, 0.18, 1.72, 3.55, "y", parent=root, verts=6)
    cylinder("Knob", 0.028, 0.04, M_CHROME, 0.18, 1.90, 3.55, "y", parent=root, verts=8)
    for x in (0.42, 0.55, 0.68):
        box("Pedal", 0.06, 0.10, 0.04, M_METAL, x, 1.42, 4.02, parent=root)
    for x in (0.52, -0.42):
        box("Cushion", 0.46, 0.12, 0.46, M_DARK, x, 1.48, 3.15, parent=root, bevel_w=0.01)
        box("Back", 0.44, 0.62, 0.10, M_DARK, x, 1.88, 2.94, parent=root, bevel_w=0.01)
    box("Curtain", 1.9, 1.15, 0.02, M_DARK, 0.05, 2.15, 2.45, parent=root)
    box("Bunk", 1.7, 0.12, 0.7, M_DARK, 0.0, 1.55, 1.15, parent=root, bevel_w=0.008)
    for s in (-1, 1):
        box("DoorCard", 0.02, 0.7, 0.85, M_DARK, s * 1.08, 1.7, 3.4, parent=root)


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
        "Interior", "SteeringWheel", "Gauges",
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
    # Nothing of the hood may rise behind the windshield. Below the glass it may
    # tuck back to the cowl, which is what keeps the side from showing a gap.
    hood_ob = bpy.data.objects["Hood"]
    for vert in hood_ob.data.vertices:
        _hx, hy, hz = G(hood_ob.matrix_world @ vert.co)
        if hy > 1.76 and hz < 4.20:
            raise SystemExit("hood still enters the cab: y%.2f z%.2f" % (hy, hz))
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
        ("tractor-cab", (0.55, 2.48, 3.2), (0.55, 2.15, 8.0)),
    ]
    for label, pos, target in views:
        # The cab shot is from the driver's eye, inside the shell. Hide the
        # shell so the picture shows the hood and the dash, as the game does
        # (the shell's inside faces are not drawn).
        inside = label == "tractor-cab"
        for ob in bpy.data.objects:
            if ob.name in ("Cab", "Sleeper") or ob.name.startswith("Windshield") or ob.name.startswith("Pillar"):
                ob.hide_render = inside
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
