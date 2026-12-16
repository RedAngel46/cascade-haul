# Original forest kit for Cascade Haul. Procedural meshes and textures, no outside files.
# Blender is Z-up. export_yup turns height into glTF Y. Origin is the trunk base.
# Vertex colour red is wind: 0 at the base, 1 at the tips. It is not a tint.
# Foliage alpha is a Math GREATER_THAN so the glTF exporter writes alphaMode MASK.
import json
import math
import os
import random
import struct

import bmesh
import bpy
import numpy as np
from mathutils import Vector

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "trees.glb")
ATLAS = 1024
BARK = 512

bpy.ops.wm.read_factory_settings(use_empty=True)


def color_layer(bm):
    layers = bm.loops.layers
    if hasattr(layers, "byte_color"):
        return layers.byte_color.new("Color")
    return layers.color.new("Color")


def new_sheet():
    mesh = bpy.data.meshes.new("sheet")
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    col = color_layer(bm)
    return mesh, bm, uv, col


def to_srgb(c):
    # Blender stores corner colours as sRGB and the glTF exporter converts them
    # back to linear. The wind weight has to survive that round trip.
    c = min(1.0, max(0.0, float(c)))
    if c <= 0.0031308:
        return c * 12.92
    return 1.055 * (c ** (1.0 / 2.4)) - 0.055


def sway_color(sway):
    # Red is the wind weight. Green and blue stay 1 so a stock glTF material,
    # which multiplies the whole vertex colour, does not black out the texture.
    return (to_srgb(sway), 1.0, 1.0, 1.0)


def add_quad(bm, uv, col, pts, uvs, sways, mat_index):
    if len(pts) != 4:
        return False
    area = (pts[1] - pts[0]).cross(pts[2] - pts[0]).length
    if area < 1e-6:
        return False
    verts = [bm.verts.new(p) for p in pts]
    try:
        face = bm.faces.new(verts)
    except ValueError:
        return False
    face.material_index = mat_index
    face.smooth = True
    for loop, uvxy, sw in zip(face.loops, uvs, sways):
        loop[uv].uv = uvxy
        loop[col] = sway_color(sw)
    return face


def add_tube(bm, uv, col, p0, p1, r0, r1, sides, sway0, sway1, mat_index, lean=0.0):
    """Open tapered tube from p0 to p1. p0/p1 are absolute points; lean is unused."""
    axis = p1 - p0
    length = axis.length
    if length < 1e-4:
        return
    axis_n = axis.normalized()
    helper = Vector((0, 0, 1)) if abs(axis_n.z) < 0.92 else Vector((1, 0, 0))
    side = axis_n.cross(helper).normalized()
    up = axis_n.cross(side).normalized()
    rings = []
    for end, rad, sw in ((0.0, r0, sway0), (1.0, r1, sway1)):
        center = p0.lerp(p1, end)
        ring = []
        for i in range(sides):
            ang = i / sides * math.tau
            pos = center + (side * math.cos(ang) + up * math.sin(ang)) * rad
            ring.append((pos, ang, sw))
        rings.append(ring)
    for i in range(sides):
        j = (i + 1) % sides
        a, b = rings[0][i], rings[0][j]
        c, d = rings[1][j], rings[1][i]
        u0, u1 = a[1] / math.tau, b[1] / math.tau
        if u1 < u0:
            u1 += 1.0
        add_quad(
            bm, uv, col,
            [a[0], b[0], c[0], d[0]],
            [(u0, 0.0), (u1, 0.0), (u1, 1.0), (u0, 1.0)],
            [a[2], b[2], c[2], d[2]],
            mat_index,
        )


def trunk(bm, uv, col, profile, sides, mat_index):
    """profile: list of (z, radius, sway, x_lean)."""
    rings = []
    for z, rad, sw, lean in profile:
        ring = []
        for i in range(sides):
            ang = i / sides * math.tau
            pos = Vector((math.cos(ang) * rad + lean, math.sin(ang) * rad, z))
            ring.append((pos, ang, sw))
        rings.append(ring)
    faces = []
    for s in range(len(rings) - 1):
        for i in range(sides):
            j = (i + 1) % sides
            a, b = rings[s][i], rings[s][j]
            c, d = rings[s + 1][j], rings[s + 1][i]
            u0 = a[1] / math.tau
            u1 = b[1] / math.tau
            if u1 < u0:
                u1 += 1.0
            v0 = s / (len(rings) - 1)
            v1 = (s + 1) / (len(rings) - 1)
            # Tile the bark about every 4 m via the v span stored later. v here is 0-1.
            face = add_quad(
                bm, uv, col,
                [a[0], b[0], c[0], d[0]],
                [(u0, v0 * 4.0), (u1, v0 * 4.0), (u1, v1 * 4.0), (u0, v1 * 4.0)],
                [a[2], b[2], c[2], d[2]],
                mat_index,
            )
            if face:
                faces.append(face)
    bm.normal_update()
    if faces:
        center = faces[0].calc_center_median()
        radial = Vector((center.x, center.y, 0.0))
        if radial.length > 1e-6 and faces[0].normal.dot(radial) < 0:
            bmesh.ops.reverse_faces(bm, faces=faces)


def card(bm, uv, col, p0, p1, width, roll, uvrect, sway0, sway1, mat_index, z_floor=0.0, z_ceil=None):
    axis = p1 - p0
    if axis.length < 1e-4:
        return
    axis_n = axis.normalized()
    helper = Vector((0, 0, 1)) if abs(axis_n.z) < 0.9 else Vector((1, 0, 0))
    side = axis_n.cross(helper).normalized()
    binorm = axis_n.cross(side).normalized()
    side = (side * math.cos(roll) + binorm * math.sin(roll)).normalized()
    half = width * 0.5
    a = p0 - side * half
    b = p1 - side * (half * 1.05)
    c = p1 + side * (half * 1.05)
    d = p0 + side * half
    pts = [a, b, c, d]
    zmin = min(p.z for p in pts)
    zmax = max(p.z for p in pts)
    lift = z_floor - zmin if zmin < z_floor else 0.0
    if z_ceil is not None and zmax + lift > z_ceil:
        lift -= zmax + lift - z_ceil
    if abs(lift) > 1e-6:
        pts = [Vector((p.x, p.y, p.z + lift)) for p in pts]
    a, b, c, d = pts
    u0, v0, u1, v1 = uvrect
    add_quad(
        bm, uv, col,
        [a, b, c, d],
        [(u0, v0), (u1, v0), (u1, v1), (u0, v1)],
        [sway0, sway1, sway1, sway0],
        mat_index,
    )


def build_impostor(bm, uv, col, height, width, uvrect, rolls, mat_index):
    u0, v0, u1, v1 = uvrect
    for roll in rolls:
        dx = math.cos(roll) * width * 0.5
        dy = math.sin(roll) * width * 0.5
        p0 = Vector((-dx, -dy, 0.0))
        p1 = Vector((dx, dy, 0.0))
        p2 = Vector((dx, dy, height))
        p3 = Vector((-dx, -dy, height))
        add_quad(
            bm, uv, col,
            [p0, p1, p2, p3],
            [(u0, v0), (u1, v0), (u1, v1), (u0, v1)],
            [0.0, 0.0, 1.0, 1.0],
            mat_index,
        )


def trunk_profile(height, r0, r1, segs, lean_top):
    rows = []
    for s in range(segs + 1):
        t = s / segs
        z = height * t
        # Root flare, then a steady taper.
        flare = 1.0 + 0.45 * max(0.0, 1.0 - t / 0.08) if t < 0.08 else 1.0
        rad = (r0 + (r1 - r0) * t) * flare
        sway = 0.32 * t
        k = 0.0
        if lean_top and t > 0.62:
            k = ((t - 0.62) / 0.38) ** 2 * lean_top
        rows.append((z, rad, sway, k))
    return rows


def conifer_crown(bm, uv, col, spec, lod, uvrect, mat_index):
    rng = random.Random(spec["seed"] + lod * 17)
    h = spec["height"]
    p = spec["lod0"] if lod == 0 else spec["lod1"]
    layers = [(1.0, p["arms"], p["segs"])]
    if p.get("inner"):
        layers.append((p["inner"], max(4, p["arms"] // 2), max(1, p["segs"] - 1)))
    for scale, arms, segs in layers:
        for w in range(p["whorls"]):
            u = (w + 0.35) / p["whorls"]
            z = h * (spec["crown0"] + (1.0 - spec["crown0"]) * u)
            rad = spec["crown_r"] * scale * ((1.0 - u) ** spec["taper"])
            rad = max(rad, 0.35)
            lean = 0.0
            if spec["lean"] and z / h > 0.62:
                lean = ((z / h - 0.62) / 0.38) ** 2 * spec["lean"]
            spin = w * 2.399963 + lod
            for arm in range(arms):
                ang = spin + arm / arms * math.tau + rng.uniform(-0.08, 0.08)
                direction = Vector((math.cos(ang), math.sin(ang), 0.0))
                length = rad * rng.uniform(0.92, 1.05)
                pts = []
                for s in range(segs + 1):
                    t = s / segs
                    droop = spec["droop"] * (t ** 1.35) * (0.35 + 0.65 * u) * length
                    pos = Vector((lean, 0.0, z)) + direction * (length * t)
                    pos.z -= droop
                    pos.z = max(0.35, min(h, pos.z))
                    pts.append(pos)
                for s in range(segs):
                    width = max(0.45, length * (0.42 if lod == 0 else 0.62) * (1.05 - 0.35 * s / segs))
                    t0 = s / segs
                    t1 = (s + 1) / segs
                    base_sw = 0.18 + 0.2 * (z / h)
                    sway0 = base_sw + (1.0 - base_sw) * t0
                    sway1 = base_sw + (1.0 - base_sw) * t1
                    rolls = p["rolls"]
                    for roll in rolls:
                        card(
                            bm, uv, col, pts[s], pts[s + 1], width, roll,
                            uvrect, sway0, sway1, mat_index, 0.0, h,
                        )


def alder_crown(bm, uv, col, lod, uvrect, mat_index):
    h = 15.0
    rng = random.Random(40 + lod)
    count = 150 if lod == 0 else 48
    center = Vector((0.0, 0.0, 9.7))
    radius = 5.3
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(count):
        t = (i + 0.5) / count
        theta = math.acos(1.0 - 2.0 * t)
        phi = golden * i
        p = Vector((
            math.sin(theta) * math.cos(phi),
            math.sin(theta) * math.sin(phi),
            math.cos(theta),
        ))
        if p.z < -0.25:
            continue
        pos = center + p * radius
        pos.z = min(h, max(4.2, pos.z))
        size = 2.15 if lod == 0 else 2.7
        sway = 0.25 + 0.75 * ((pos.z - 4.2) / (h - 4.2))
        # Face the card outward, then a second one crossed.
        outward = Vector((p.x, p.y, 0.0))
        if outward.length < 1e-4:
            outward = Vector((1.0, 0.0, 0.0))
        outward.normalize()
        tangent = Vector((-outward.y, outward.x, 0.0))
        jitter = rng.uniform(-0.25, 0.25)
        a = pos - tangent * size * 0.5
        b = pos + tangent * size * 0.5
        card(bm, uv, col, a, b, size * 0.85, jitter, uvrect, sway * 0.65, 1.0, mat_index, 0.0, h)
        card(bm, uv, col, a, b, size * 0.85, jitter + 1.15, uvrect, sway * 0.65, 1.0, mat_index, 0.0, h)


def snag_stubs(bm, uv, col, lod, mat_index):
    rng = random.Random(5 + lod)
    count = 5 if lod == 0 else 3
    for i in range(count):
        z = 3.2 + i * (6.2 / count)
        ang = rng.uniform(0, math.tau)
        droop = rng.uniform(0.4, 1.1)
        length = rng.uniform(0.7, 1.5)
        p0 = Vector((math.cos(ang) * 0.28, math.sin(ang) * 0.28, z))
        p1 = p0 + Vector((math.cos(ang) * length, math.sin(ang) * length, -droop))
        add_tube(bm, uv, col, p0, p1, 0.09, 0.025, 5, 0.05 + z / 12.0 * 0.2, 0.85, mat_index)
    # A few splinters at the break.
    for i in range(3 if lod == 0 else 1):
        ang = i * 2.1
        p0 = Vector((math.cos(ang) * 0.12, math.sin(ang) * 0.12, 11.4))
        p1 = p0 + Vector((math.cos(ang) * 0.35, math.sin(ang) * 0.35, 0.55))
        add_tube(bm, uv, col, p0, p1, 0.05, 0.01, 4, 0.3, 0.7, mat_index)


def finish(name, bm, materials, limit):
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    tris = len(bm.faces)
    if tris > limit:
        raise SystemExit(f"{name} has {tris} triangles, limit {limit}")
    if tris < 2:
        raise SystemExit(f"{name} is empty")
    bm.normal_update()
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    if "Color" not in mesh.color_attributes:
        raise SystemExit(f"{name} is missing the Color attribute")
    mesh.color_attributes.active_color = mesh.color_attributes["Color"]
    mesh.color_attributes.render_color_index = mesh.color_attributes.find("Color")
    for mat in materials:
        mesh.materials.append(mat)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    print(f"MESH {name} tris {tris}")
    return tris


# --- textures -----------------------------------------------------------------

def bleed(rgb, alpha, rounds=10):
    out = rgb.copy()
    filled = alpha > 0.2
    for _ in range(rounds):
        grown = filled.copy()
        nxt = out.copy()
        for dy, dx in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            src = np.roll(filled, (dy, dx), (0, 1))
            col = np.roll(out, (dy, dx), (0, 1))
            if dy == 1:
                src[0, :] = False
            elif dy == -1:
                src[-1, :] = False
            if dx == 1:
                src[:, 0] = False
            elif dx == -1:
                src[:, -1] = False
            take = ~grown & src
            nxt[take] = col[take]
            grown |= src
        out = nxt
        filled = grown
    return out


def stamp_disk(alpha, x, y, rad):
    h, w = alpha.shape
    r = int(math.ceil(rad))
    x0, x1 = max(0, int(x) - r), min(w, int(x) + r + 1)
    y0, y1 = max(0, int(y) - r), min(h, int(y) + r + 1)
    if x0 >= x1 or y0 >= y1:
        return
    yy, xx = np.ogrid[y0:y1, x0:x1]
    mask = (yy - y) ** 2 + (xx - x) ** 2 <= rad * rad
    view = alpha[y0:y1, x0:x1]
    view[mask] = 1.0


def paint_needles(alpha, x0, y0, x1, y1, rng, droop):
    """Clumps of needles, dense enough to read as a branch and still cut out."""
    sub = alpha[y0:y1, x0:x1]
    h, w = sub.shape
    yy, xx = np.ogrid[0:h, 0:w]
    for _ in range(220):
        cx = rng.uniform(0.06, 0.94) * w
        cy = rng.uniform(0.08, 0.92) * h
        rw = rng.uniform(0.045, 0.11) * w
        rh = rw * rng.uniform(0.28, 0.7)
        ang = rng.uniform(-1.1, 1.1) + droop * 0.35
        ca, sa = math.cos(ang), math.sin(ang)
        dx = xx - cx
        dy = yy - cy
        lx = (dx * ca + dy * sa) / max(rw, 1.0)
        ly = (-dx * sa + dy * ca) / max(rh, 1.0)
        sub[(lx * lx + ly * ly) <= 1.0] = 1.0
    edge_y = np.minimum(np.arange(h), h - 1 - np.arange(h)).astype(np.float32)
    edge_x = np.minimum(np.arange(w), w - 1 - np.arange(w)).astype(np.float32)
    feather = np.clip(np.minimum(edge_y[:, None], edge_x[None, :]) / 18.0, 0.0, 1.0)
    tip = np.linspace(1.0, 0.55, w, dtype=np.float32)
    sub *= feather * tip[None, :]


def paint_leaves(alpha, x0, y0, x1, y1, rng):
    sub = alpha[y0:y1, x0:x1]
    h, w = sub.shape
    yy, xx = np.ogrid[0:h, 0:w]
    for _ in range(80):
        cx = rng.uniform(0.1, 0.9) * w
        cy = rng.uniform(0.1, 0.9) * h
        rw = rng.uniform(0.035, 0.08) * w
        rh = rw * rng.uniform(1.5, 2.4)
        ang = rng.uniform(0, math.pi)
        ca, sa = math.cos(ang), math.sin(ang)
        dx = xx - cx
        dy = yy - cy
        lx = (dx * ca + dy * sa) / rw
        ly = (-dx * sa + dy * ca) / rh
        sub[(lx * lx + ly * ly) <= 1.0] = 1.0
    yy_i = np.minimum(np.arange(h), h - 1 - np.arange(h)).astype(np.float32)
    xx_i = np.minimum(np.arange(w), w - 1 - np.arange(w)).astype(np.float32)
    feather = np.clip(np.minimum(yy_i[:, None], xx_i[None, :]) / 14.0, 0.0, 1.0)
    sub *= feather


def paint_impostor(alpha, rgb, x0, y0, x1, y1, kind, color):
    h = y1 - y0
    w = x1 - x0
    yy, xx = np.mgrid[0:h, 0:w]
    u = (xx + 0.5) / w
    v = (yy + 0.5) / h
    cx = u - 0.5
    if kind == "Snag":
        trunk_m = np.abs(cx) < 0.08 * (1.15 - 0.35 * v)
        stub = (np.abs(v - 0.45) < 0.03) & (np.abs(cx) < 0.22) & (cx * np.sign(cx - 0.02) > 0)
        stub2 = (np.abs(v - 0.68) < 0.025) & (np.abs(cx + 0.12) < 0.14) & (cx < 0)
        mask = trunk_m | stub | stub2
        rgb[y0:y1, x0:x1] = (0.34, 0.33, 0.30)
    elif kind == "Alder":
        crown = ((cx / 0.42) ** 2 + ((v - 0.62) / 0.30) ** 2) <= 1.0
        trunk_m = (v < 0.48) & (np.abs(cx) < 0.035)
        mask = crown | trunk_m
        rgb[y0:y1, x0:x1] = color
    else:
        # Cone: wide low, pointed top. Cedar hangs, hemlock leans.
        lean = 0.10 * np.maximum(v - 0.7, 0.0) if kind == "Hemlock" else 0.0
        if kind == "Cedar":
            width = 0.46 * (1.0 - v) ** 0.55
            hang = (v < 0.55) & (np.abs(cx) > width * 0.45) & (np.abs(cx) < width * 1.05) & (((xx // 6) + (yy // 10)) % 2 == 0)
        elif kind == "Hemlock":
            width = 0.34 * (1.0 - v) ** 0.8
            hang = np.zeros_like(cx, dtype=bool)
        else:
            width = 0.46 * (1.0 - v) ** 0.72
            hang = np.zeros_like(cx, dtype=bool)
        body = (v > 0.08) & (np.abs(cx - lean) < width)
        trunk_m = (v < 0.22) & (np.abs(cx) < 0.045)
        mask = body | trunk_m | hang
        rgb[y0:y1, x0:x1] = color
    alpha[y0:y1, x0:x1][mask] = 1.0
    # Ragged edge: knock a few pixels so the billboard is not a perfect triangle.
    rng = np.random.default_rng(100 + len(kind))
    noise = rng.random((h, w))
    edge = alpha[y0:y1, x0:x1]
    edge[(noise < 0.08) & (v < 0.95)] *= 0.0


def shade_block(rgb, x0, y0, x1, y1, tint):
    h = y1 - y0
    w = x1 - x0
    yy = np.linspace(0, 5, h, dtype=np.float32)
    xx = np.linspace(0, 7, w, dtype=np.float32)
    shade = 0.78 + 0.22 * (0.5 + 0.5 * np.sin(yy)[:, None] * np.cos(xx)[None, :])
    block = rgb[y0:y1, x0:x1]
    block *= shade[..., None]
    block *= np.array(tint, dtype=np.float32)


def make_atlas():
    rgb = np.zeros((ATLAS, ATLAS, 3), dtype=np.float32)
    alpha = np.zeros((ATLAS, ATLAS), dtype=np.float32)
    rng = random.Random(9)
    blocks = {
        "Fir": (0, 512, 512, 1024, (0.22, 0.46, 0.16), 0.15),
        "Cedar": (512, 512, 1024, 1024, (0.40, 0.52, 0.16), 0.85),
        "Hemlock": (0, 256, 512, 512, (0.20, 0.40, 0.26), 0.35),
        "Alder": (512, 256, 1024, 512, (0.62, 0.70, 0.22), 0.0),
    }
    for name, (x0, y0, x1, y1, color, droop) in blocks.items():
        rgb[y0:y1, x0:x1] = color
        if name == "Alder":
            paint_leaves(alpha, x0, y0, x1, y1, rng)
        else:
            paint_needles(alpha, x0, y0, x1, y1, rng, droop)
        shade_block(rgb, x0, y0, x1, y1, (1, 1, 1))
    impostors = {
        "Fir": (0, 0, 204, 256, (0.24, 0.48, 0.18)),
        "Cedar": (204, 0, 410, 256, (0.42, 0.54, 0.18)),
        "Hemlock": (410, 0, 614, 256, (0.22, 0.42, 0.28)),
        "Alder": (614, 0, 818, 256, (0.64, 0.72, 0.24)),
        "Snag": (818, 0, 1024, 256, (0.48, 0.46, 0.42)),
    }
    for name, (x0, y0, x1, y1, color) in impostors.items():
        rgb[y0:y1, x0:x1] = color
        paint_impostor(alpha, rgb, x0, y0, x1, y1, name, color)
    # Bleed inside each cell so mipmaps pick up leaf colour, not black or white.
    cells = list(blocks.values()) + [(a, b, c, d, e) for a, b, c, d, e in (tuple(v) for v in impostors.values())]
    # Simpler: bleed the whole atlas after stamping a gutter of alpha 0 between cells.
    # Bleed inside each cell so a mipmap picks up leaf colour, not the next species.
    for x0, y0, x1, y1, *_rest in list(blocks.values()) + list(impostors.values()):
        rgb[y0:y1, x0:x1] = bleed(rgb[y0:y1, x0:x1], alpha[y0:y1, x0:x1], 12)
    rgb = np.clip(rgb, 0.0, 1.0)
    alpha = np.clip(alpha, 0.0, 1.0)
    px = np.dstack([rgb, alpha])
    img = bpy.data.images.new("atlas", ATLAS, ATLAS, alpha=True)
    img.pixels.foreach_set(px.reshape(-1))
    img.pack()
    try:
        img.colorspace_settings.name = "sRGB"
    except Exception as exc:
        print("atlas colorspace", exc)

    # Normal from the alpha slope. Flat where there is no foliage.
    gy, gx = np.gradient(alpha)
    nx, ny, nz = -gx * 2.5, -gy * 2.5, np.full_like(alpha, 1.0)
    length = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    n = np.dstack([(nx / length) * 0.5 + 0.5, (ny / length) * 0.5 + 0.5, (nz / length) * 0.5 + 0.5])
    nimg = bpy.data.images.new("atlas_normal", ATLAS, ATLAS, alpha=False)
    nimg.pixels.foreach_set(np.dstack([n, np.ones_like(alpha)]).reshape(-1))
    nimg.pack()
    try:
        nimg.colorspace_settings.name = "Non-Color"
    except Exception as exc:
        print("normal colorspace", exc)
    return img, nimg


def paint_bark(kind, rng):
    h = w = BARK
    y = np.linspace(0, 1, h, dtype=np.float32)[:, None]
    x = np.linspace(0, 1, w, dtype=np.float32)[None, :]
    n = rng.random((h, w)).astype(np.float32)
    # A little structure, not grainy noise, so WebP stays small.
    n = n * 0.35 + np.roll(n, 3, 0) * 0.25 + np.roll(n, 5, 1) * 0.2 + 0.1
    def tone(color, shade):
        return np.array(color, dtype=np.float32).reshape(1, 1, 3) * shade[:, :, None]

    if kind == "Fir":
        furrow = (np.sin(x * 48.0) > 0.35).astype(np.float32)
        rgb = tone((0.55, 0.32, 0.18), (0.75 + 0.3 * n) * (1.0 - 0.28 * furrow))
    elif kind == "Cedar":
        fibre = 0.82 + 0.18 * np.sin(x * 90.0 + y * 4.0)
        rgb = tone((0.68, 0.50, 0.32), fibre * (0.85 + 0.2 * n))
    elif kind == "Hemlock":
        plate = ((np.sin(x * 30.0) > 0) & (np.sin(y * 22.0) > 0)).astype(np.float32)
        rgb = tone((0.42, 0.32, 0.22), (0.8 + 0.25 * n) * (1.0 - 0.18 * plate))
    elif kind == "Alder":
        lent = (np.abs(np.sin(y * 70.0)) > 0.92).astype(np.float32) * (np.sin(x * 40.0) > 0.2)
        rgb = tone((0.82, 0.78, 0.68), (0.92 + 0.1 * n) * (1.0 - 0.22 * lent))
    else:
        crack = (np.sin(x * 26.0 + y * 3.0) > 0.55).astype(np.float32)
        rgb = tone((0.58, 0.56, 0.50), (0.8 + 0.2 * n) * (1.0 - 0.28 * crack))
    px = np.zeros((h, w, 4), dtype=np.float32)
    px[:, :, :3] = np.clip(rgb, 0.0, 1.0)
    px[:, :, 3] = 1.0
    img = bpy.data.images.new("bark_" + kind, w, h, alpha=False)
    img.pixels.foreach_set(px.reshape(-1))
    img.pack()
    try:
        img.colorspace_settings.name = "sRGB"
    except Exception as exc:
        print("bark colorspace", exc)
    return img


def make_material_bark(name, image):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    bsdf = mat.node_tree.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
    bsdf.inputs["Roughness"].default_value = 0.9
    bsdf.inputs["Metallic"].default_value = 0.0
    node = mat.node_tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    mat.node_tree.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
    return mat


def make_material_foliage(name, albedo, normal):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
    bsdf.inputs["Roughness"].default_value = 0.78
    bsdf.inputs["Metallic"].default_value = 0.0
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = albedo
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    ntex = nt.nodes.new("ShaderNodeTexImage")
    ntex.image = normal
    nmap = nt.nodes.new("ShaderNodeNormalMap")
    nmap.inputs["Strength"].default_value = 0.45
    nt.links.new(ntex.outputs["Color"], nmap.inputs["Color"])
    nt.links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    clip = nt.nodes.new("ShaderNodeMath")
    clip.operation = "GREATER_THAN"
    clip.inputs[1].default_value = 0.5
    nt.links.new(tex.outputs["Alpha"], clip.inputs[0])
    nt.links.new(clip.outputs["Value"], bsdf.inputs["Alpha"])
    return mat


# UV rects match the atlas. v=0 is the bottom row of the numpy image.
UV = {
    "Fir": (0.0, 0.5, 0.5, 1.0),
    "Cedar": (0.5, 0.5, 1.0, 1.0),
    "Hemlock": (0.0, 0.25, 0.5, 0.5),
    "Alder": (0.5, 0.25, 1.0, 0.5),
}
IMP = {
    "Fir": (0.0, 0.0, 204 / 1024, 0.25),
    "Cedar": (204 / 1024, 0.0, 410 / 1024, 0.25),
    "Hemlock": (410 / 1024, 0.0, 614 / 1024, 0.25),
    "Alder": (614 / 1024, 0.0, 818 / 1024, 0.25),
    "Snag": (818 / 1024, 0.0, 1.0, 0.25),
}

CONIFERS = {
    "Fir": dict(height=30.0, base_r=0.62, top_r=0.05, crown0=0.16, crown_r=6.4, taper=0.78, droop=0.22, lean=0.0, seed=11,
                lod0=dict(sides=6, tsegs=8, whorls=12, arms=8, segs=2, rolls=(0.2, 1.35), inner=0.48),
                lod1=dict(sides=5, tsegs=4, whorls=6, arms=6, segs=1, rolls=(0.3, 1.4), inner=0.0),
                impostor_w=13.0),
    "Cedar": dict(height=25.0, base_r=0.9, top_r=0.09, crown0=0.10, crown_r=8.0, taper=0.48, droop=1.05, lean=0.0, seed=23,
                  lod0=dict(sides=6, tsegs=8, whorls=11, arms=8, segs=3, rolls=(0.15, 1.2), inner=0.55),
                  lod1=dict(sides=5, tsegs=4, whorls=6, arms=5, segs=2, rolls=(0.2, 1.3), inner=0.0),
                  impostor_w=16.0),
    "Hemlock": dict(height=22.0, base_r=0.45, top_r=0.035, crown0=0.20, crown_r=5.4, taper=0.85, droop=0.55, lean=2.8, seed=37,
                    lod0=dict(sides=6, tsegs=9, whorls=12, arms=7, segs=2, rolls=(0.25, 1.3), inner=0.5),
                    lod1=dict(sides=5, tsegs=4, whorls=6, arms=5, segs=1, rolls=(0.3, 1.4), inner=0.0),
                    impostor_w=10.5),
}


def build_all(atlas, normal, barks, needles, leaves):
    counts = {}
    for name, spec in CONIFERS.items():
        bark = barks[name]
        for lod, limit in ((0, 3000), (1, 600)):
            mesh, bm, uv, col = new_sheet()
            p = spec["lod0"] if lod == 0 else spec["lod1"]
            trunk(bm, uv, col, trunk_profile(spec["height"], spec["base_r"], spec["top_r"], p["tsegs"], spec["lean"]), p["sides"], 0)
            conifer_crown(bm, uv, col, spec, lod, UV[name], 1)
            counts[f"{name}_LOD{lod}"] = finish(f"{name}_LOD{lod}", bm, [bark, needles], limit)
        mesh, bm, uv, col = new_sheet()
        build_impostor(bm, uv, col, spec["height"], spec["impostor_w"], IMP[name], (0.0, 1.047, 2.094), 0)
        counts[f"{name}_LOD2"] = finish(f"{name}_LOD2", bm, [needles], 8)

    # Red alder. Pale bark, rounded leaf crown, 15 m.
    bark = barks["Alder"]
    for lod, limit, sides, segs in ((0, 3000, 6, 7), (1, 600, 5, 4)):
        mesh, bm, uv, col = new_sheet()
        trunk(bm, uv, col, trunk_profile(8.6, 0.30, 0.08, segs, 0.0), sides, 0)
        alder_crown(bm, uv, col, lod, UV["Alder"], 1)
        counts[f"Alder_LOD{lod}"] = finish(f"Alder_LOD{lod}", bm, [bark, leaves], limit)
    mesh, bm, uv, col = new_sheet()
    build_impostor(bm, uv, col, 15.0, 10.0, IMP["Alder"], (0.0, 1.047, 2.094), 0)
    counts["Alder_LOD2"] = finish("Alder_LOD2", bm, [leaves], 8)

    # Dead snag, 12 m, no foliage on the near LODs.
    bark = barks["Snag"]
    for lod, limit, sides, segs in ((0, 3000, 7, 10), (1, 600, 5, 5)):
        mesh, bm, uv, col = new_sheet()
        profile = trunk_profile(11.5, 0.42, 0.16, segs, 0.15)
        profile[-1] = (12.0, 0.07, 0.34, 0.25)
        trunk(bm, uv, col, profile, sides, 0)
        snag_stubs(bm, uv, col, lod, 0)
        counts[f"Snag_LOD{lod}"] = finish(f"Snag_LOD{lod}", bm, [bark], limit)
    mesh, bm, uv, col = new_sheet()
    # Two crossed quads. The dead silhouette sits on the shared atlas, so this
    # mesh uses Needles (the atlas) rather than the opaque bark.
    build_impostor(bm, uv, col, 12.0, 3.4, IMP["Snag"], (0.0, 1.571), 0)
    counts["Snag_LOD2"] = finish("Snag_LOD2", bm, [needles], 8)
    return counts


def export_glb():
    import addon_utils
    addon_utils.enable("io_scene_gltf2")
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    chosen = None
    for quality in (64, 50, 38, 28):
        bpy.ops.export_scene.gltf(
            filepath=OUT,
            export_format="GLB",
            export_apply=True,
            export_yup=True,
            export_materials="EXPORT",
            export_cameras=False,
            export_lights=False,
            export_image_format="WEBP",
            export_image_quality=quality,
            export_vertex_color="ACTIVE",
        )
        size = os.path.getsize(OUT)
        print("EXPORT", quality, size)
        chosen = (quality, size)
        if size <= 2_500_000:
            break
    if chosen[1] > 2_500_000:
        raise SystemExit(f"trees.glb is {chosen[1]} bytes")
    return chosen


def verify():
    data = open(OUT, "rb").read()
    if data[:4] != b"glTF":
        raise SystemExit("not a glb")
    off = 12
    js = None
    while off + 8 <= len(data):
        clen = struct.unpack_from("<I", data, off)[0]
        ctype = data[off + 4:off + 8]
        chunk = data[off + 8:off + 8 + clen]
        if ctype == b"JSON":
            js = json.loads(chunk)
        off += 8 + clen
    names = sorted(m["name"] for m in js["meshes"])
    print("NAMES", " ".join(names))
    for mat in js["materials"]:
        alpha = mat.get("alphaMode", "OPAQUE")
        print("MAT", mat["name"], alpha, "double", mat.get("doubleSided", False), "cutoff", mat.get("alphaCutoff"))
    for mesh in js["meshes"]:
        for prim in mesh["primitives"]:
            attrs = prim["attributes"]
            if "COLOR_0" not in attrs:
                raise SystemExit(mesh["name"] + " missing COLOR_0")
            acc = js["accessors"][attrs["POSITION"]]
            print("BOUNDS", mesh["name"], "min", [round(v, 2) for v in acc["min"]], "max", [round(v, 2) for v in acc["max"]])
    for image in js.get("images", []):
        print("IMAGE", image.get("mimeType"), image.get("name"))
    expect = []
    for species in ("Fir", "Cedar", "Hemlock", "Alder", "Snag"):
        for lod in (0, 1, 2):
            expect.append(f"{species}_LOD{lod}")
    missing = [n for n in expect if n not in names]
    if missing:
        raise SystemExit("missing " + " ".join(missing))
    print("VERIFY OK", os.path.getsize(OUT))


def main():
    print("textures")
    atlas, normal = make_atlas()
    barks = {}
    for kind in ("Fir", "Cedar", "Hemlock", "Alder", "Snag"):
        barks[kind] = make_material_bark("Bark_" + kind, paint_bark(kind, np.random.default_rng({"Fir": 3, "Cedar": 5, "Hemlock": 7, "Alder": 11, "Snag": 13}[kind])))
    needles = make_material_foliage("Needles", atlas, normal)
    leaves = make_material_foliage("Leaves", atlas, normal)
    print("meshes")
    build_all(atlas, normal, barks, needles, leaves)
    export_glb()
    verify()


if __name__ == "__main__":
    main()
