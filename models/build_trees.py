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


def card(bm, uv, col, p0, p1, width, roll, uvrect, sway0, sway1, mat_index, z_floor=0.0, z_ceil=None, split=True):
    """A shallow V along the twig, so the spray is still visible edge-on."""
    axis = p1 - p0
    if axis.length < 1e-4:
        return
    axis_n = axis.normalized()
    helper = Vector((0, 0, 1)) if abs(axis_n.z) < 0.9 else Vector((1, 0, 0))
    side = axis_n.cross(helper).normalized()
    binorm = axis_n.cross(side).normalized()
    side = (side * math.cos(roll) + binorm * math.sin(roll)).normalized()
    normal = axis_n.cross(side).normalized()
    half = width * 0.5
    bend = half * 0.55
    a = p0 - side * half
    b = p1 - side * (half * 1.04)
    c = p1 + side * (half * 1.04)
    d = p0 + side * half
    m0 = p0 + normal * bend
    m1 = p1 + normal * bend
    pts = [a, b, c, d, m0, m1]
    zmin = min(p.z for p in pts)
    zmax = max(p.z for p in pts)
    lift = z_floor - zmin if zmin < z_floor else 0.0
    if z_ceil is not None and zmax + lift > z_ceil:
        lift -= zmax + lift - z_ceil
    if abs(lift) > 1e-6:
        pts = [Vector((p.x, p.y, p.z + lift)) for p in pts]
        a, b, c, d, m0, m1 = pts
    u0, v0, u1, v1 = uvrect
    vm = (v0 + v1) * 0.5
    if split:
        left = [(u0, v0), (u1, v0), (u1, vm), (u0, vm)]
        right = [(u0, vm), (u1, vm), (u1, v1), (u0, v1)]
    else:
        left = right = [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]
    add_quad(bm, uv, col, [a, b, m1, m0], left, [sway0, sway1, sway1, sway0], mat_index)
    add_quad(bm, uv, col, [m0, m1, c, d], right, [sway0, sway1, sway1, sway0], mat_index)


def build_impostor(bm, uv, col, views, mat_index):
    """Two crossed quads, each the size of one baked side view."""
    for v in views:
        roll = v["roll"]
        rx, ry = math.cos(roll), math.sin(roll)
        xmin, xmax = v["xmin"], v["xmax"]
        zmin, zmax = v["zmin"], v["zmax"]
        p0 = Vector((xmin * rx, xmin * ry, zmin))
        p1 = Vector((xmax * rx, xmax * ry, zmin))
        p2 = Vector((xmax * rx, xmax * ry, zmax))
        p3 = Vector((xmin * rx, xmin * ry, zmax))
        u0, v0, u1, v1 = v["uv"]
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
    """A spiral of curved branches, not flat shelves. Narrow sprays fill the cone."""
    rng = random.Random(spec["seed"] + lod * 17)
    h = spec["height"]
    p = spec["lod0"] if lod == 0 else spec["lod1"]
    groups = [(p["count"], 1.0, True)]
    if p.get("fill"):
        groups.append((p["fill"], 0.58, False))
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for count, scale, twigs in groups:
        segs = p["segs"]
        for i in range(count):
            u = (i + 0.5) / count
            z = h * (spec["crown0"] + (1.0 - spec["crown0"]) * u)
            rad = spec["crown_r"] * scale * ((1.0 - u) ** spec["taper"])
            rad = max(rad, 0.4)
            lean = 0.0
            if spec["lean"] and z / h > 0.62:
                lean = ((z / h - 0.62) / 0.38) ** 2 * spec["lean"]
            ang = i * golden + rng.uniform(-0.12, 0.12)
            direction = Vector((math.cos(ang), math.sin(ang), 0.0))
            curl = Vector((-direction.y, direction.x, 0.0)) * rng.uniform(-0.22, 0.22)
            length = rad * rng.uniform(0.78, 1.06)
            pts = []
            for s in range(segs + 1):
                t = s / segs
                droop = spec["droop"] * (t ** 1.45) * (0.4 + 0.6 * u) * length
                lift = 0.06 * length * math.sin(math.pi * t)
                pos = Vector((lean, 0.0, z)) + direction * (length * t) + curl * (length * t * t)
                pos.z += lift - droop
                pos.z = max(0.4, min(h, pos.z))
                pts.append(pos)
            for s in range(segs):
                width = max(0.55, length * (0.52 if lod == 0 else 0.44) * (1.08 - 0.22 * s / max(1, segs)))
                t0 = s / segs
                t1 = (s + 1) / segs
                base_sw = 0.16 + 0.22 * (z / h)
                sway0 = base_sw + (1.0 - base_sw) * t0
                sway1 = base_sw + (1.0 - base_sw) * t1
                for roll in p["rolls"]:
                    card(
                        bm, uv, col, pts[s], pts[s + 1], width, roll,
                        uvrect, sway0, sway1, mat_index, 0.0, h,
                    )
            if twigs and lod == 0 and i % 2 == 0:
                src = pts[max(1, segs - 1)]
                hang = src + direction * (length * 0.18) + curl * (length * 0.08)
                hang.z -= length * (0.1 + 0.12 * min(1.2, spec["droop"]))
                hang.z = max(0.35, min(h, hang.z))
                card(
                    bm, uv, col, src, hang, max(0.28, length * 0.12), p["rolls"][0] + 0.9,
                    uvrect, 0.55, 1.0, mat_index, 0.0, h,
                )


def alder_crown(bm, uv, col, lod, uvrect, mat_index):
    """Leaves hung along arching limbs, so the crown is a rounded tree and not a shell of cards."""
    h = 15.0
    rng = random.Random(40 + lod)
    limbs = 10 if lod == 0 else 6
    per = 22 if lod == 0 else 8
    for i in range(limbs):
        ang = i / limbs * math.tau + rng.uniform(-0.18, 0.18)
        length = rng.uniform(4.4, 5.5)
        side = rng.uniform(-0.7, 0.7)
        for k in range(per):
            t = (k + 1) / per
            radial = length * math.sin(t * math.pi * 0.48)
            z = 5.2 + 8.2 * (t ** 0.62) - 2.1 * (t ** 2)
            z = min(h - 0.15, max(4.3, z))
            yaw = ang + side * t
            pos = Vector((math.cos(yaw) * radial, math.sin(yaw) * radial, z))
            size = (2.05 if lod == 0 else 2.45) * (0.72 + 0.4 * t)
            sway = 0.28 + 0.72 * t
            tangent = Vector((math.cos(yaw), math.sin(yaw), -0.42)).normalized()
            a = pos - tangent * size * 0.45
            b = pos + tangent * size * 0.5
            a.z = min(h, max(4.2, a.z))
            b.z = min(h, max(4.2, b.z))
            jitter = rng.uniform(-0.3, 0.3)
            card(bm, uv, col, a, b, size * 0.72, jitter, uvrect, sway * 0.6, 1.0, mat_index, 0.0, h, split=False)
            card(bm, uv, col, a, b, size * 0.72, jitter + 1.15, uvrect, sway * 0.6, 1.0, mat_index, 0.0, h, split=False)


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


def stroke(mask, x0, y0, x1, y1, thick=1):
    h, w = mask.shape
    n = int(math.hypot(x1 - x0, y1 - y0)) + 1
    if n < 1:
        return
    xs = np.linspace(x0, x1, n)
    ys = np.linspace(y0, y1, n)
    xi = np.clip(np.rint(xs).astype(np.int32), 0, w - 1)
    yi = np.clip(np.rint(ys).astype(np.int32), 0, h - 1)
    mask[yi, xi] = True
    if thick:
        mask[np.clip(yi + 1, 0, h - 1), xi] = True
        mask[np.clip(yi - 1, 0, h - 1), xi] = True
        mask[yi, np.clip(xi + 1, 0, w - 1)] = True
        mask[yi, np.clip(xi - 1, 0, w - 1)] = True


def crisp_alpha(mask):
    """Hard interior, one pixel of partial alpha on the edge."""
    alpha = np.zeros(mask.shape, dtype=np.float32)
    alpha[mask] = 1.0
    edge = np.zeros(mask.shape, dtype=bool)
    edge[1:, :] |= mask[:-1, :]
    edge[:-1, :] |= mask[1:, :]
    edge[:, 1:] |= mask[:, :-1]
    edge[:, :-1] |= mask[:, 1:]
    edge &= ~mask
    alpha[edge] = 0.7
    return alpha


def paint_needles(alpha, rgb, x0, y0, x1, y1, kind):
    """A twig with needle sprays. About half the card stays empty, edges stay sharp."""
    sub_a = alpha[y0:y1, x0:x1]
    sub_c = rgb[y0:y1, x0:x1]
    h, w = sub_a.shape
    mask = np.zeros((h, w), dtype=bool)
    if kind == "Fir":
        color = np.array((0.10, 0.24, 0.18), dtype=np.float32)
        cy = h * 0.50
        for x in range(8, w - 8):
            y = int(cy + math.sin(x * 0.04) * 2.0)
            mask[max(0, y - 1):min(h, y + 2), x] = True
        i = 0
        for x in range(8, w - 8, 3):
            y = cy + math.sin(x * 0.04) * 2.0
            i += 1
            for side in (-1, 1):
                for k in range(3):
                    ang = side * (math.pi * 0.5 + (k - 1) * 0.30 + ((i * 3) % 5 - 2) * 0.05)
                    reach = (0.20 + (i % 4) * 0.035) * (1.0 if k == 1 else 0.70)
                    if i % 9 == 0:
                        reach *= 0.45
                    length = h * reach
                    stroke(mask, x, y, x + math.cos(ang) * 5.0, y + math.sin(ang) * length, 0)
    elif kind == "Hemlock":
        color = np.array((0.16, 0.32, 0.22), dtype=np.float32)
        # Two flat layers. Needles stay shallow, with sky between them.
        i = 0
        for cyb in (0.32, 0.68):
            cy = h * cyb
            for x in range(6, w - 6):
                y = int(cy + math.sin(x * 0.07 + cyb * 4) * 1.0)
                if 0 <= y < h:
                    mask[y, x] = True
            for x in range(8, w - 8, 5):
                y = cy + math.sin(x * 0.07 + cyb * 4) * 1.0
                i += 1
                for side in (-1, 1):
                    for ang_k, len_k in ((0.16, 0.18), (0.42, 0.30)):
                        ang = side * ang_k
                        length = h * len_k * (0.82 + (i % 3) * 0.1)
                        stroke(mask, x, y, x + math.cos(ang) * length, y + math.sin(ang) * length, 0)
    else:
        # Cedar: flat yellow-green fans that hang, with holes between the fronds.
        color = np.array((0.46, 0.52, 0.16), dtype=np.float32)
        for band, cyb, spacing, reach in ((0, 0.80, 22, 0.40), (1, 0.48, 26, 0.30)):
            cy = h * cyb
            for x in range(10, w - 10):
                y = int(cy + math.sin(x * 0.025 + band) * 1.2)
                mask[max(0, y - 1):min(h, y + 2), x] = True
            for x in range(18, w - 18, spacing):
                y = cy + math.sin(x * 0.025 + band) * 1.2
                for k in range(6):
                    ang = -0.35 - k * 0.38
                    length = h * reach * (0.75 + (k % 3) * 0.12)
                    px, py = -math.sin(ang), math.cos(ang)
                    stroke(mask, x, y, x + math.cos(ang) * length, y + math.sin(ang) * length, 0)
                    for s in (-1, 1):
                        off = s * 2.4
                        stroke(
                            mask,
                            x + px * off, y + py * off,
                            x + math.cos(ang) * length * 0.62 + px * off,
                            y + math.sin(ang) * length * 0.62 + py * off,
                            0,
                        )
    sub_c[:] = color
    if kind == "Hemlock":
        tip = np.linspace(0.82, 1.22, w, dtype=np.float32)
        sub_c *= tip[None, :, None]
    np.clip(sub_c, 0.0, 1.0, out=sub_c)
    sub_a[:] = crisp_alpha(mask)
    print(f"SPRAY {kind} fill {float((sub_a > 0.5).mean()):.2f}")


def paint_leaves(alpha, rgb, x0, y0, x1, y1, rng):
    """Separate mid-green leaves in clusters, with sky between them."""
    sub_a = alpha[y0:y1, x0:x1]
    sub_c = rgb[y0:y1, x0:x1]
    h, w = sub_a.shape
    mask = np.zeros((h, w), dtype=bool)
    yy, xx = np.ogrid[0:h, 0:w]
    cols, rows = 5, 3
    mid = np.array((0.22, 0.40, 0.16), dtype=np.float32)
    light = np.array((0.30, 0.48, 0.20), dtype=np.float32)
    sub_c[:] = mid
    for r in range(rows):
        for c in range(cols):
            cx = (c + 0.5) / cols * w + rng.uniform(-16, 16)
            cy = (r + 0.5) / rows * h + rng.uniform(-10, 10)
            rw = w * rng.uniform(0.034, 0.046)
            rh = rw * rng.uniform(1.8, 2.3)
            ang = rng.uniform(-0.9, 0.9)
            ca, sa = math.cos(ang), math.sin(ang)
            dx = xx - cx
            dy = yy - cy
            lx = (dx * ca + dy * sa) / max(rw, 1.0)
            ly = (-dx * sa + dy * ca) / max(rh, 1.0)
            leaf = (lx * lx + ly * ly) <= 1.0
            leaf &= lx > -0.72
            mask |= leaf
            sub_c[leaf] = light if (r + c) % 2 else mid
            bx = cx + rng.uniform(8, 18) * (1 if (r + c) % 2 == 0 else -1)
            by = cy + rng.uniform(-6, 6)
            ang2 = ang + rng.uniform(-0.4, 0.4)
            ca2, sa2 = math.cos(ang2), math.sin(ang2)
            dx2 = xx - bx
            dy2 = yy - by
            rw2, rh2 = rw * 0.72, rh * 0.72
            lx2 = (dx2 * ca2 + dy2 * sa2) / max(rw2, 1.0)
            ly2 = (-dx2 * sa2 + dy2 * ca2) / max(rh2, 1.0)
            buddy = (lx2 * lx2 + ly2 * ly2) <= 1.0
            buddy &= lx2 > -0.7
            mask |= buddy
            sub_c[buddy] = light
    sub_a[:] = crisp_alpha(mask)
    print("SPRAY Alder fill", round(float((sub_a > 0.5).mean()), 2))



def paint_foliage(rgb, alpha):
    """Species sprays in the top three quarters. The bottom band is left for the bake."""
    rng = random.Random(9)
    blocks = {
        "Fir": (0, 512, 512, 1024),
        "Cedar": (512, 512, 1024, 1024),
        "Hemlock": (0, 256, 512, 512),
        "Alder": (512, 256, 1024, 512),
    }
    for name, (x0, y0, x1, y1) in blocks.items():
        if name == "Alder":
            paint_leaves(alpha, rgb, x0, y0, x1, y1, rng)
        else:
            paint_needles(alpha, rgb, x0, y0, x1, y1, name)
        rgb[y0:y1, x0:x1] = bleed(rgb[y0:y1, x0:x1], alpha[y0:y1, x0:x1], 8)
    return blocks


def new_image(name, rgba, colorspace):
    h, w = rgba.shape[:2]
    img = bpy.data.images.new(name, w, h, alpha=True)
    img.pixels.foreach_set(np.ascontiguousarray(rgba, dtype=np.float32).reshape(-1))
    img.pack()
    try:
        img.colorspace_settings.name = colorspace
    except Exception as exc:
        print("colorspace", name, exc)
    return img


def update_image(img, rgba):
    img.pixels.foreach_set(np.ascontiguousarray(rgba, dtype=np.float32).reshape(-1))
    img.pack()


def normal_rgba(alpha):
    # Gentle slope. A hard alpha edge would otherwise bake as a black rim.
    gy, gx = np.gradient(alpha.astype(np.float32))
    nx = -gx * 0.8
    ny = -gy * 0.8
    nz = np.ones_like(alpha, dtype=np.float32)
    length = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-8
    return np.dstack([
        (nx / length) * 0.5 + 0.5,
        (ny / length) * 0.5 + 0.5,
        (nz / length) * 0.5 + 0.5,
        np.ones_like(alpha, dtype=np.float32),
    ]).astype(np.float32)


def sample_map(tex, u, v, wrap):
    th, tw = tex.shape[:2]
    if wrap:
        u = np.mod(u, 1.0)
        v = np.mod(v, 1.0)
    else:
        u = np.clip(u, 0.0, 0.9999)
        v = np.clip(v, 0.0, 0.9999)
    x = (u * (tw - 1)).astype(np.int32)
    y = (v * (th - 1)).astype(np.int32)
    return tex[y, x]


def mesh_arrays(obj):
    mesh = obj.data
    mesh.calc_loop_triangles()
    ntri = len(mesh.loop_triangles)
    loops = np.empty(ntri * 3, dtype=np.int32)
    mesh.loop_triangles.foreach_get("loops", loops)
    polys = np.empty(ntri, dtype=np.int32)
    mesh.loop_triangles.foreach_get("polygon_index", polys)
    loop_verts = np.empty(len(mesh.loops), dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loop_verts)
    coords = np.empty(len(mesh.vertices) * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", coords)
    uvs = np.empty(len(mesh.loops) * 2, dtype=np.float32)
    mesh.uv_layers.active.data.foreach_get("uv", uvs)
    pmats = np.empty(len(mesh.polygons), dtype=np.int32)
    mesh.polygons.foreach_get("material_index", pmats)
    tri_loops = loops.reshape(-1, 3)
    return (
        coords.reshape(-1, 3),
        loop_verts[tri_loops],
        uvs.reshape(-1, 2)[tri_loops],
        pmats[polys],
    )


def frame_view(coords, roll, height):
    rx, ry = math.cos(roll), math.sin(roll)
    sx = coords[:, 0] * rx + coords[:, 1] * ry
    pad = max(0.15, float(sx.max() - sx.min()) * 0.04)
    return {
        "roll": roll,
        "xmin": float(sx.min()) - pad,
        "xmax": float(sx.max()) + pad,
        "zmin": 0.0,
        "zmax": float(height),
    }


def pack_views(views):
    """One row of side views, aspect kept, sitting in the bottom of the 1024 atlas."""
    aspects = []
    for v in views:
        aspects.append((v["xmax"] - v["xmin"]) / max(1e-3, v["zmax"] - v["zmin"]))
    row_h = 1024.0 / sum(aspects)
    row_h = int(max(32, min(248, math.floor(row_h))))
    raw = [a * row_h for a in aspects]
    widths = [max(4, int(round(w))) for w in raw]
    guard = 0
    while sum(widths) > 1024 and guard < 6000:
        widths[max(range(len(widths)), key=lambda i: widths[i])] -= 1
        guard += 1
    while sum(widths) < 1024 and guard < 9000:
        widths[max(range(len(widths)), key=lambda i: raw[i] - widths[i])] += 1
        guard += 1
    x = 0
    for v, w in zip(views, widths):
        v["px0"] = x
        v["px1"] = x + w
        v["ph"] = row_h
        v["uv"] = (x / ATLAS, 0.0, (x + w) / ATLAS, row_h / ATLAS)
        x += w
    print("IMPOSTOR row", row_h, "px, used", x)
    return row_h


def raster_view(coords, tri_vidx, tri_uv, tri_mat, view, atlas_rgb, atlas_a, bark_rgb):
    roll = view["roll"]
    rx, ry = math.cos(roll), math.sin(roll)
    fx, fy = -ry, rx
    xmin, xmax = view["xmin"], view["xmax"]
    zmin, zmax = view["zmin"], view["zmax"]
    px0, px1, ch = view["px0"], view["px1"], view["ph"]
    cw = px1 - px0
    cell_c = np.zeros((ch, cw, 3), dtype=np.float32)
    cell_a = np.zeros((ch, cw), dtype=np.float32)
    depth = np.full((ch, cw), -1e9, dtype=np.float32)
    span_x = max(xmax - xmin, 1e-4)
    span_z = max(zmax - zmin, 1e-4)
    for i in range(len(tri_mat)):
        p = coords[tri_vidx[i]]
        sx = p[:, 0] * rx + p[:, 1] * ry
        sz = p[:, 2]
        sd = p[:, 0] * fx + p[:, 1] * fy
        px = (sx - xmin) / span_x * (cw - 1)
        py = (sz - zmin) / span_z * (ch - 1)
        minx = int(math.floor(float(px.min())))
        maxx = int(math.ceil(float(px.max())))
        miny = int(math.floor(float(py.min())))
        maxy = int(math.ceil(float(py.max())))
        if maxx < 0 or maxy < 0 or minx >= cw or miny >= ch:
            continue
        minx = max(minx, 0)
        miny = max(miny, 0)
        maxx = min(maxx, cw - 1)
        maxy = min(maxy, ch - 1)
        x0p, x1p, x2p = float(px[0]), float(px[1]), float(px[2])
        y0p, y1p, y2p = float(py[0]), float(py[1]), float(py[2])
        den = (y1p - y2p) * (x0p - x2p) + (x2p - x1p) * (y0p - y2p)
        if abs(den) < 1e-6:
            continue
        ys, xs = np.mgrid[miny:maxy + 1, minx:maxx + 1]
        xf = xs.astype(np.float32) + 0.5
        yf = ys.astype(np.float32) + 0.5
        w0 = ((y1p - y2p) * (xf - x2p) + (x2p - x1p) * (yf - y2p)) / den
        w1 = ((y2p - y0p) * (xf - x2p) + (x0p - x2p) * (yf - y2p)) / den
        w2 = 1.0 - w0 - w1
        inside = (w0 >= -0.002) & (w1 >= -0.002) & (w2 >= -0.002)
        if not np.any(inside):
            continue
        d = w0 * float(sd[0]) + w1 * float(sd[1]) + w2 * float(sd[2])
        closer = inside & (d > depth[miny:maxy + 1, minx:maxx + 1])
        if not np.any(closer):
            continue
        uv = tri_uv[i]
        uu = w0 * float(uv[0, 0]) + w1 * float(uv[1, 0]) + w2 * float(uv[2, 0])
        vv = w0 * float(uv[0, 1]) + w1 * float(uv[1, 1]) + w2 * float(uv[2, 1])
        if int(tri_mat[i]) == 0:
            col = sample_map(bark_rgb, uu, vv, True)
            write = closer
        else:
            col = sample_map(atlas_rgb, uu, vv, False)
            fa = sample_map(atlas_a, uu, vv, False)
            write = closer & (fa >= 0.5)
        if not np.any(write):
            continue
        sub_d = depth[miny:maxy + 1, minx:maxx + 1]
        sub_c = cell_c[miny:maxy + 1, minx:maxx + 1]
        sub_a = cell_a[miny:maxy + 1, minx:maxx + 1]
        sub_d[write] = d[write]
        sub_c[write] = col[write]
        sub_a[write] = 1.0
    filled = cell_a > 0.5
    if np.any(filled):
        cell_c[~filled] = cell_c[filled].mean(axis=0)
    cell_a = crisp_alpha(filled)
    atlas_rgb[0:ch, px0:px1] = np.clip(cell_c, 0.0, 1.0)
    atlas_a[0:ch, px0:px1] = cell_a


def bake_impostors(rgb, alpha, bark_px, heights):
    """Render each LOD0 from two side angles into the bottom of the atlas."""
    views = []
    cached = {}
    for name in ("Fir", "Cedar", "Hemlock", "Alder", "Snag"):
        coords, tri_vidx, tri_uv, tri_mat = mesh_arrays(bpy.data.objects[name + "_LOD0"])
        cached[name] = (coords, tri_vidx, tri_uv, tri_mat)
        for roll in (0.0, math.pi * 0.5):
            view = frame_view(coords, roll, heights[name])
            view["name"] = name
            views.append(view)
    pack_views(views)
    for view in views:
        name = view["name"]
        coords, tri_vidx, tri_uv, tri_mat = cached[name]
        raster_view(coords, tri_vidx, tri_uv, tri_mat, view, rgb, alpha, bark_px[name])
        print("BAKE", name, "roll", round(view["roll"], 3), "uv", tuple(round(u, 3) for u in view["uv"]))
    row_h = views[0]["ph"]
    if row_h < 256:
        # Keep the unused strip the colour of the baked row, so a mipmap does not pick up black.
        rgb[row_h:256] = rgb[row_h - 1]
    return views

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
        # Grey-white bark with a few large dark patches.
        patch = (np.sin(x * 7.5 + 0.6) * np.sin(y * 5.0 + 1.2) > 0.42).astype(np.float32)
        patch2 = (np.sin(x * 11.0 + 2.0) * np.sin(y * 3.4) > 0.70).astype(np.float32)
        dark = np.clip(patch * 0.62 + patch2 * 0.40, 0.0, 1.0)
        rgb = tone((0.76, 0.75, 0.72), (0.90 + 0.12 * n) * (1.0 - 0.70 * dark))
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
    return img, px[:, :, :3].copy()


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
    nmap.inputs["Strength"].default_value = 0.25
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

CONIFERS = {
    "Fir": dict(height=30.0, base_r=0.62, top_r=0.05, crown0=0.16, crown_r=6.4, taper=0.78, droop=0.38, lean=0.0, seed=11,
                lod0=dict(sides=6, tsegs=8, count=96, segs=2, rolls=(0.2, 1.35), fill=24),
                lod1=dict(sides=5, tsegs=4, count=28, segs=2, rolls=(0.3, 1.45), fill=0),
                impostor_w=13.0),
    "Cedar": dict(height=25.0, base_r=0.9, top_r=0.09, crown0=0.10, crown_r=8.0, taper=0.48, droop=1.05, lean=0.0, seed=23,
                  lod0=dict(sides=6, tsegs=8, count=88, segs=2, rolls=(0.15, 1.2), fill=20),
                  lod1=dict(sides=5, tsegs=4, count=26, segs=2, rolls=(0.25, 1.4), fill=0),
                  impostor_w=16.0),
    "Hemlock": dict(height=22.0, base_r=0.45, top_r=0.035, crown0=0.20, crown_r=5.4, taper=0.85, droop=0.55, lean=2.8, seed=37,
                    lod0=dict(sides=6, tsegs=9, count=92, segs=2, rolls=(0.25, 1.3), fill=22),
                    lod1=dict(sides=5, tsegs=4, count=26, segs=2, rolls=(0.3, 1.45), fill=0),
                    impostor_w=10.5),
}


def build_near(barks, needles, leaves):
    counts = {}
    for name, spec in CONIFERS.items():
        bark = barks[name]
        for lod, limit in ((0, 3000), (1, 600)):
            mesh, bm, uv, col = new_sheet()
            p = spec["lod0"] if lod == 0 else spec["lod1"]
            trunk(bm, uv, col, trunk_profile(spec["height"], spec["base_r"], spec["top_r"], p["tsegs"], spec["lean"]), p["sides"], 0)
            conifer_crown(bm, uv, col, spec, lod, UV[name], 1)
            counts[f"{name}_LOD{lod}"] = finish(f"{name}_LOD{lod}", bm, [bark, needles], limit)

    # Red alder. Thin grey trunk, rounded leaf crown, 15 m.
    bark = barks["Alder"]
    for lod, limit, sides, segs in ((0, 3000, 6, 7), (1, 600, 5, 4)):
        mesh, bm, uv, col = new_sheet()
        trunk(bm, uv, col, trunk_profile(8.6, 0.16, 0.04, segs, 0.0), sides, 0)
        alder_crown(bm, uv, col, lod, UV["Alder"], 1)
        counts[f"Alder_LOD{lod}"] = finish(f"Alder_LOD{lod}", bm, [bark, leaves], limit)

    # Dead snag, 12 m, no foliage on the near LODs.
    bark = barks["Snag"]
    for lod, limit, sides, segs in ((0, 3000, 7, 10), (1, 600, 5, 5)):
        mesh, bm, uv, col = new_sheet()
        profile = trunk_profile(11.5, 0.42, 0.16, segs, 0.15)
        profile[-1] = (12.0, 0.07, 0.34, 0.25)
        trunk(bm, uv, col, profile, sides, 0)
        snag_stubs(bm, uv, col, lod, 0)
        counts[f"Snag_LOD{lod}"] = finish(f"Snag_LOD{lod}", bm, [bark], limit)
    return counts


def build_far(views, needles, leaves):
    """LOD2 is two crossed quads textured with the baked side views."""
    counts = {}
    by = {}
    for v in views:
        by.setdefault(v["name"], []).append(v)
    for name in ("Fir", "Cedar", "Hemlock"):
        mesh, bm, uv, col = new_sheet()
        build_impostor(bm, uv, col, by[name], 0)
        counts[f"{name}_LOD2"] = finish(f"{name}_LOD2", bm, [needles], 8)
    mesh, bm, uv, col = new_sheet()
    build_impostor(bm, uv, col, by["Alder"], 0)
    counts["Alder_LOD2"] = finish("Alder_LOD2", bm, [leaves], 8)
    mesh, bm, uv, col = new_sheet()
    # The dead silhouette sits on the shared atlas, so this mesh uses Needles.
    build_impostor(bm, uv, col, by["Snag"], 0)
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
    rgb = np.zeros((ATLAS, ATLAS, 3), dtype=np.float32)
    alpha = np.zeros((ATLAS, ATLAS), dtype=np.float32)
    paint_foliage(rgb, alpha)
    atlas = new_image("atlas", np.dstack([np.clip(rgb, 0.0, 1.0), np.clip(alpha, 0.0, 1.0)]), "sRGB")
    normal = new_image("atlas_normal", normal_rgba(alpha), "Non-Color")
    barks = {}
    bark_px = {}
    seeds = {"Fir": 3, "Cedar": 5, "Hemlock": 7, "Alder": 11, "Snag": 13}
    for kind in ("Fir", "Cedar", "Hemlock", "Alder", "Snag"):
        img, arr = paint_bark(kind, np.random.default_rng(seeds[kind]))
        barks[kind] = make_material_bark("Bark_" + kind, img)
        bark_px[kind] = arr
    needles = make_material_foliage("Needles", atlas, normal)
    leaves = make_material_foliage("Leaves", atlas, normal)
    print("meshes")
    counts = build_near(barks, needles, leaves)
    heights = {name: spec["height"] for name, spec in CONIFERS.items()}
    heights["Alder"] = 15.0
    heights["Snag"] = 12.0
    print("bake")
    views = bake_impostors(rgb, alpha, bark_px, heights)
    update_image(atlas, np.dstack([np.clip(rgb, 0.0, 1.0), np.clip(alpha, 0.0, 1.0)]))
    update_image(normal, normal_rgba(alpha))
    counts.update(build_far(views, needles, leaves))
    for name in sorted(counts):
        print("COUNT", name, counts[name])
    export_glb()
    verify()


if __name__ == "__main__":
    main()
