# Roadside ground cover for Cascade Haul. Original, no outside art.
# One 1024 atlas. Vertex colour red is wind (0 at the root, 1 at the tip),
# the same channel the trees use. Green and blue stay 1 so the texture
# is not multiplied down to black. Each mesh sits on the ground at its origin.
import json
import math
import os
import random
import struct
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Vector

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "groundcover.glb")
SHOTS = "/tmp"

bpy.ops.wm.read_factory_settings(use_empty=True)


def to_srgb(c):
    c = min(1.0, max(0.0, float(c)))
    if c <= 0.0031308:
        return c * 12.92
    return 1.055 * (c ** (1.0 / 2.4)) - 0.055


def sway_color(sway):
    return (to_srgb(sway), 1.0, 1.0, 1.0)


def bleed(rgb, alpha, rounds=8):
    out = rgb.copy()
    filled = alpha > 0.2
    h, w = alpha.shape
    for _ in range(rounds):
        nxt = out.copy()
        nxt_fill = filled.copy()
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if dx == 0 and dy == 0:
                    continue
                shifted = np.roll(np.roll(out, dy, 0), dx, 1)
                mask = np.roll(np.roll(filled, dy, 0), dx, 1) & ~filled
                nxt[mask] = shifted[mask]
                nxt_fill |= mask
        out = nxt
        filled = nxt_fill
    return out


def ellipse(yy, xx, cx, cy, rx, ry, rot=0.0):
    c, s = math.cos(rot), math.sin(rot)
    dx, dy = xx - cx, yy - cy
    lx = c * dx + s * dy
    ly = -s * dx + c * dy
    return (lx / rx) ** 2 + (ly / ry) ** 2 <= 1.0


def paint_atlas():
    """1024 square. Row 0 is the bottom, which is UV v = 0."""
    n = 1024
    rgb = np.zeros((n, n, 3), dtype=np.float32)
    alpha = np.zeros((n, n), dtype=np.float32)
    yy, xx = np.mgrid[0:n, 0:n]
    y = yy / (n - 1)
    x = xx / (n - 1)

    # Fern frond, upper left. Stem up the middle, pinnae to either side.
    fern = (x < 0.5) & (y >= 0.5)
    fx = (x - 0.25) / 0.25
    fy = (y - 0.5) / 0.5
    stem = (np.abs(fx) < 0.035) & (fy > 0.02) & (fy < 0.98)
    pinna = np.zeros_like(fy, dtype=bool)
    for i in range(14):
        t = 0.08 + i * 0.062
        reach = 0.92 * math.sin(math.pi * min(1.0, t / 0.85))
        tilt = 0.55
        for side in (-1, 1):
            pinna |= ellipse(fy, fx, side * reach * 0.55, t + 0.02, reach * 0.72, 0.045, rot=side * tilt)
    frond = fern & (stem | pinna)
    tone = 0.75 + 0.25 * fy
    rgb[frond, 0] = (0.10 * tone)[frond]
    rgb[frond, 1] = (0.34 * tone)[frond]
    rgb[frond, 2] = (0.12 * tone)[frond]
    alpha[frond] = 1.0

    # One salal leaf. Each card in the bush uses this, so the cell is a single leaf.
    leaf = ellipse(y, x, 0.76, 0.75, 0.16, 0.09, 0.5)
    vein = ellipse(y, x, 0.76, 0.75, 0.12, 0.012, 0.5)
    rgb[leaf, 0] = 0.13
    rgb[leaf, 1] = 0.40
    rgb[leaf, 2] = 0.16
    rgb[vein, 1] = 0.30
    alpha[leaf] = 1.0

    # One grass blade, tapered, so a card does not repeat a whole clump.
    along = np.clip((y - 0.04) / 0.42, 0, 1)
    half = 0.012 * (1.0 - along * 0.85)
    blade = (np.abs(x - 0.16) < half) & (y > 0.03) & (y < 0.47) & (x < 0.33)
    rgb[blade, 0] = 0.16 + 0.08 * along[blade]
    rgb[blade, 1] = 0.36 + 0.12 * along[blade]
    rgb[blade, 2] = 0.12
    alpha[blade] = 1.0

    # Bark, lower middle. Opaque.
    bark = (x >= 0.33) & (x < 0.66) & (y < 0.5)
    nx = np.sin(x * 90.0) * np.sin(y * 40.0)
    crack = (np.sin(x * 70.0 + y * 8.0) > 0.55).astype(np.float32)
    base = 0.45 + 0.12 * nx - 0.18 * crack
    rgb[bark, 0] = np.clip(0.42 * (0.8 + base), 0, 1)[bark]
    rgb[bark, 1] = np.clip(0.28 * (0.8 + base), 0, 1)[bark]
    rgb[bark, 2] = np.clip(0.16 * (0.8 + base), 0, 1)[bark]
    alpha[bark] = 1.0

    # Mossy basalt, lower right. Opaque.
    rock = (x >= 0.66) & (y < 0.5)
    grain = 0.55 + 0.2 * np.sin(x * 50 + y * 37) * np.sin(y * 23)
    moss = (np.sin(x * 28 + 1.2) * np.sin(y * 19 + 0.4) > 0.15).astype(np.float32)
    rgb[rock, 0] = np.clip(0.28 * grain * (1 - 0.45 * moss) + 0.12 * moss, 0, 1)[rock]
    rgb[rock, 1] = np.clip(0.30 * grain * (1 - 0.2 * moss) + 0.34 * moss, 0, 1)[rock]
    rgb[rock, 2] = np.clip(0.27 * grain * (1 - 0.35 * moss) + 0.14 * moss, 0, 1)[rock]
    alpha[rock] = 1.0

    rgb = bleed(rgb, alpha)
    px = np.zeros((n, n, 4), dtype=np.float32)
    px[:, :, :3] = np.clip(rgb, 0, 1)
    px[:, :, 3] = alpha
    img = bpy.data.images.new("ground-atlas", n, n, alpha=True)
    img.pixels.foreach_set(px.reshape(-1))
    img.pack()
    try:
        img.colorspace_settings.name = "sRGB"
    except Exception as exc:
        print("colorspace", exc)
    return img


def make_material(image):
    mat = bpy.data.materials.new("cover")
    mat.use_nodes = True
    mat.use_backface_culling = False
    nt = mat.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Base Color"].default_value = (1, 1, 1, 1)
    bsdf.inputs["Roughness"].default_value = 0.86
    bsdf.inputs["Metallic"].default_value = 0.0
    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = image
    nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    clip = nt.nodes.new("ShaderNodeMath")
    clip.operation = "GREATER_THAN"
    clip.inputs[1].default_value = 0.5
    nt.links.new(tex.outputs["Alpha"], clip.inputs[0])
    nt.links.new(clip.outputs["Value"], bsdf.inputs["Alpha"])
    return mat


def new_sheet():
    bm = bmesh.new()
    uv = bm.loops.layers.uv.new("UVMap")
    col = bm.loops.layers.color.new("Color")
    return bm, uv, col


def add_quad(bm, uv, col, pts, uvs, sways):
    verts = [bm.verts.new(p) for p in pts]
    try:
        face = bm.faces.new(verts)
    except ValueError:
        return
    face.smooth = True
    for loop, uvxy, sw in zip(face.loops, uvs, sways):
        loop[uv].uv = uvxy
        loop[col] = sway_color(sw)


def finish(name, bm, mat, limit):
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    tris = len(bm.faces)
    print("MESH", name, tris)
    if tris > limit or tris < 2:
        raise SystemExit("%s tris %d" % (name, tris))
    bm.normal_update()
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()
    mesh.color_attributes.active_color = mesh.color_attributes["Color"]
    mesh.color_attributes.render_color_index = mesh.color_attributes.find("Color")
    mesh.materials.append(mat)
    ob = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(ob)
    return ob


# UV rects in the atlas. (u0, v0, u1, v1), v = 0 at the bottom.
FERN = (0.02, 0.52, 0.48, 0.98)
SALAL = (0.55, 0.55, 0.98, 0.96)
GRASS = (0.02, 0.04, 0.30, 0.46)
BARK = (0.36, 0.05, 0.62, 0.45)
MOSS = (0.70, 0.05, 0.96, 0.45)


def uv_of(rect, u, v):
    return (rect[0] + (rect[2] - rect[0]) * u, rect[1] + (rect[3] - rect[1]) * v)


def card(bm, uv, col, p0, p1, width, rect, sway0, sway1):
    """A two-sided strip from p0 to p1. Width is full width at the tip."""
    axis = p1 - p0
    if axis.length < 1e-4:
        return
    up = Vector((0, 0, 1))
    side = axis.cross(up)
    if side.length < 1e-4:
        side = Vector((1, 0, 0))
    side.normalize()
    a = p0 + side * width * 0.15
    b = p0 - side * width * 0.15
    c = p1 - side * width * 0.5
    d = p1 + side * width * 0.5
    uvs = [uv_of(rect, 0, 0), uv_of(rect, 1, 0), uv_of(rect, 1, 1), uv_of(rect, 0, 1)]
    sw = [sway0, sway0, sway1, sway1]
    add_quad(bm, uv, col, [a, b, c, d], uvs, sw)
    add_quad(bm, uv, col, [b, a, d, c], uvs, sw)


def ribbon(bm, uv, col, p0, p1, width, rect, sway0, sway1, roll=0.0):
    """A bent spray. One surface; the game draws both sides."""
    axis = p1 - p0
    if axis.length < 1e-4:
        return
    axis_n = axis.normalized()
    helper = Vector((0, 0, 1)) if abs(axis_n.z) < 0.85 else Vector((1, 0, 0))
    side = axis_n.cross(helper).normalized()
    up = axis_n.cross(side).normalized()
    side = (side * math.cos(roll) + up * math.sin(roll)).normalized()
    normal = axis_n.cross(side).normalized()
    half = width * 0.5
    bend = half * 0.6
    a = p0 - side * half
    b = p1 - side * half * 0.7
    c = p1 + side * half * 0.7
    d = p0 + side * half
    m0 = p0 + normal * bend
    m1 = p1 + normal * bend
    left = [uv_of(rect, 0, 0), uv_of(rect, 1, 0), uv_of(rect, 1, 0.5), uv_of(rect, 0, 0.5)]
    right = [uv_of(rect, 0, 0.5), uv_of(rect, 1, 0.5), uv_of(rect, 1, 1), uv_of(rect, 0, 1)]
    add_quad(bm, uv, col, [a, b, m1, m0], left, [sway0, sway1, sway1, sway0])
    add_quad(bm, uv, col, [m0, m1, c, d], right, [sway0, sway1, sway1, sway0])


def fern(mat):
    """Arching fronds. Each one is a pair of crossed ribbons, so it keeps its shape edge-on."""
    bm, uv, col = new_sheet()
    for i in range(7):
        yaw = math.tau * i / 7 + (0.18 if i % 2 else -0.05)
        length = 0.82 if i % 2 == 0 else 0.6
        steps = 4
        pts = []
        for s in range(steps + 1):
            t = s / steps
            radial = length * t
            z = 0.03 + 0.26 * math.sin(math.pi * t * 0.92) + 0.04 * t
            pts.append(Vector((math.cos(yaw) * radial, math.sin(yaw) * radial, z)))
        for s in range(steps):
            width = 0.2 * (1.05 - 0.28 * s / steps)
            ribbon(bm, uv, col, pts[s], pts[s + 1], width, FERN, s / steps, (s + 1) / steps, 0.15)
            ribbon(bm, uv, col, pts[s], pts[s + 1], width * 0.85, FERN, s / steps, (s + 1) / steps, 1.15)
    return finish("Fern", bm, mat, 300)


def salal(mat):
    """Oval leaves lying over a low mound, overlapping, not spokes from the centre."""
    bm, uv, col = new_sheet()
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(52):
        yaw = i * golden
        radial = 0.02 + 0.24 * ((i * 0.31) % 1.0)
        z = 0.1 + 0.26 * (1.0 - radial / 0.28) ** 1.3
        center = Vector((math.cos(yaw) * radial, math.sin(yaw) * radial, z))
        leaf = yaw + 0.5
        direction = Vector((math.cos(leaf) * 0.07, math.sin(leaf) * 0.07, 0.03))
        ribbon(bm, uv, col, center - direction, center + direction, 0.09, SALAL, 0.15, 0.75, 0.35)
    return finish("Salal", bm, mat, 300)


def blade(bm, uv, col, base, mid, tip, width, sway_tip):
    """One curved blade, two quads sharing the middle so it stays in one piece."""
    def side_of(p, nxt):
        axis = nxt - p
        side = axis.cross(Vector((0.0, 0.0, 1.0)))
        if side.length < 1e-5:
            side = Vector((1.0, 0.0, 0.0))
        return side.normalized()

    s0 = side_of(base, mid)
    s1 = side_of(mid, tip)

    def quad(p0, p1, w0, w1, side0, side1, v0, v1, sw0, sw1):
        add_quad(
            bm, uv, col,
            [p0 - side0 * w0, p0 + side0 * w0, p1 + side1 * w1, p1 - side1 * w1],
            [uv_of(GRASS, 0, v0), uv_of(GRASS, 1, v0), uv_of(GRASS, 1, v1), uv_of(GRASS, 0, v1)],
            [sw0, sw0, sw1, sw1],
        )

    quad(base, mid, width, width * 0.62, s0, s1, 0.0, 0.55, 0.0, sway_tip * 0.45)
    quad(mid, tip, width * 0.62, width * 0.16, s1, s1, 0.55, 1.0, sway_tip * 0.45, sway_tip)


def grass(name, mat, seed, tall):
    """A tuft of thin curved blades, thickest in the middle."""
    bm, uv, col = new_sheet()
    rng = random.Random(seed)
    count = 32 if tall > 0.4 else 40
    for i in range(count):
        yaw = rng.uniform(0, math.tau)
        rad = (rng.random() ** 0.7) * 0.07
        base = Vector((math.cos(yaw) * rad, math.sin(yaw) * rad, 0.0))
        length = tall * rng.uniform(0.55, 1.05)
        if rad < 0.025:
            length *= 1.1
        lean = (0.05 + rad * 2.2) * rng.uniform(0.6, 1.2)
        mid = base + Vector((math.cos(yaw) * lean * 0.4, math.sin(yaw) * lean * 0.4, length * 0.62))
        tip = base + Vector((math.cos(yaw) * lean, math.sin(yaw) * lean, length))
        blade(bm, uv, col, base, mid, tip, rng.uniform(0.012, 0.022), 1.0)
    return finish(name, bm, mat, 300)


def rock(name, mat, size, seed, limit=600):
    bm = bmesh.new()
    div = 3 if size > 1.0 else 2
    bmesh.ops.create_icosphere(bm, subdivisions=div, radius=1.0)
    rng = random.Random(seed)
    for v in bm.verts:
        n = v.co.normalized()
        bump = 0.22 * math.sin(n.x * 5.5 + seed) * math.cos(n.y * 4.2 + n.z * 3.1)
        bump += 0.1 * math.sin(n.z * 9 + n.x * 3)
        bump += rng.uniform(-0.06, 0.06)
        v.co = n * (1.0 + bump)
        v.co.x *= 1.25
        v.co.y *= 0.82
        v.co.z *= 0.62
    zs = [v.co.z for v in bm.verts]
    z0 = min(zs)
    scale = size * 0.55
    for v in bm.verts:
        v.co.x *= scale
        v.co.y *= scale
        v.co.z = (v.co.z - z0) * scale
    uv = bm.loops.layers.uv.new("UVMap")
    col = bm.loops.layers.color.new("Color")
    for face in bm.faces:
        up = face.normal.z
        rect = MOSS if up > 0.35 else BARK
        for loop in face.loops:
            co = loop.vert.co
            u = (math.atan2(co.y, co.x) / math.tau) + 0.5
            v = min(1.0, max(0.0, co.z / max(0.2, size)))
            loop[uv].uv = uv_of(rect, u, v)
            loop[col] = sway_color(0.0)
    return finish(name, bm, mat, limit)


def stump(mat):
    bm, uv, col = new_sheet()
    sides = 8
    h, r = 0.62, 0.38
    ring = []
    for i in range(sides):
        a = math.tau * i / sides
        ring.append(Vector((math.cos(a) * r, math.sin(a) * r, h)))
    for i in range(sides):
        j = (i + 1) % sides
        a0 = math.tau * i / sides
        a1 = math.tau * j / sides
        p0 = Vector((math.cos(a0) * r * 1.08, math.sin(a0) * r * 1.08, 0))
        p1 = Vector((math.cos(a1) * r * 1.08, math.sin(a1) * r * 1.08, 0))
        add_quad(
            bm, uv, col, [p0, p1, ring[j], ring[i]],
            [uv_of(BARK, i / sides, 0), uv_of(BARK, j / sides, 0), uv_of(BARK, j / sides, 1), uv_of(BARK, i / sides, 1)],
            [0, 0, 0, 0],
        )
    # Cut top. An inner ring keeps the face from pinching to one vertex.
    inner = []
    for i in range(sides):
        a = math.tau * i / sides
        inner.append(Vector((math.cos(a) * r * 0.18, math.sin(a) * r * 0.18, h + 0.015)))
    for i in range(sides):
        j = (i + 1) % sides
        add_quad(
            bm, uv, col, [ring[i], ring[j], inner[j], inner[i]],
            [uv_of(BARK, 0.15, 0.7), uv_of(BARK, 0.85, 0.7), uv_of(BARK, 0.7, 0.35), uv_of(BARK, 0.3, 0.35)],
            [0, 0, 0, 0],
        )
    return finish("Stump", bm, mat, 300)


def log(mat):
    bm, uv, col = new_sheet()
    sides = 8
    length = 8.0
    steps = 6
    rings = []
    for s in range(steps + 1):
        t = s / steps
        zc = 0.30 + 0.04 * math.sin(t * math.pi)
        rad = 0.34 * (1.0 - 0.18 * t)
        x = -length * 0.5 + length * t
        ring = []
        for i in range(sides):
            a = math.tau * i / sides
            ring.append(Vector((x, math.cos(a) * rad, zc + math.sin(a) * rad * 0.85)))
        rings.append(ring)
    for s in range(steps):
        for i in range(sides):
            j = (i + 1) % sides
            add_quad(
                bm, uv, col,
                [rings[s][i], rings[s][j], rings[s + 1][j], rings[s + 1][i]],
                [uv_of(BARK, i / sides, s / steps), uv_of(BARK, j / sides, s / steps),
                 uv_of(MOSS if i > sides * 0.6 else BARK, j / sides, (s + 1) / steps),
                 uv_of(MOSS if i > sides * 0.6 else BARK, i / sides, (s + 1) / steps)],
                [0, 0, 0, 0],
            )
    # Broken near end, closed with a small inner ring.
    ring = rings[-1]
    inner = []
    for i in range(sides):
        a = math.tau * i / sides
        inner.append(ring[i] * 0.22 + Vector((length * 0.5, 0, 0.32)) * 0.78)
    for i in range(sides):
        j = (i + 1) % sides
        add_quad(
            bm, uv, col, [ring[i], ring[j], inner[j], inner[i]],
            [uv_of(BARK, 0.2, 0.3), uv_of(BARK, 0.8, 0.3), uv_of(BARK, 0.65, 0.15), uv_of(BARK, 0.35, 0.15)],
            [0, 0, 0, 0],
        )
    return finish("Log", bm, mat, 300)


def export_glb():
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
        export_image_format="WEBP",
        export_image_quality=70,
        export_vertex_color="ACTIVE",
    )
    size = os.path.getsize(OUT)
    print("WROTE", OUT, size)
    if size > 1_500_000:
        raise SystemExit("groundcover.glb is %d bytes" % size)


def verify():
    data = open(OUT, "rb").read()
    clen = struct.unpack_from("<I", data, 12)[0]
    gltf = json.loads(data[20:20 + clen])
    names = sorted(m["name"] for m in gltf["meshes"])
    print("NAMES", " ".join(names))
    expect = ["Fern", "Salal", "GrassA", "GrassB", "RockA", "RockB", "RockC", "Stump", "Log"]
    missing = [n for n in expect if n not in names]
    if missing:
        raise SystemExit("missing " + " ".join(missing))
    for mesh in gltf["meshes"]:
        for prim in mesh["primitives"]:
            if "COLOR_0" not in prim["attributes"]:
                raise SystemExit(mesh["name"] + " missing COLOR_0")
    print("VERIFY OK")


def render_views():
    scene = bpy.context.scene
    for candidate in ("BLENDER_EEVEE_NEXT", "BLENDER_EEVEE"):
        try:
            scene.render.engine = candidate
            break
        except Exception:
            continue
    scene.render.resolution_x = 1280
    scene.render.resolution_y = 720
    scene.render.image_settings.file_format = "PNG"
    world = bpy.data.worlds.new("Preview")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (0.55, 0.62, 0.58, 1)
    bg.inputs[1].default_value = 1.0
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.0
    sun.rotation_euler = (math.radians(50), 0.2, math.radians(20))
    bpy.context.collection.objects.link(sun)
    # Spread them only for the picture. The file itself keeps every origin on the ground.
    spots = {
        "Fern": (0, 0, 0), "Salal": (1.6, 0, 0), "GrassA": (3.0, 0, 0), "GrassB": (4.2, 0, 0),
        "RockA": (5.6, 0, 0), "RockB": (7.6, 0, 0), "RockC": (11.2, 0, 0),
        "Stump": (14.5, 0, 0), "Log": (20.0, 0.4, 0),
    }
    for name, loc in spots.items():
        bpy.data.objects[name].location = loc
    plain = bpy.data.materials.new("preview-ground")
    plain.use_nodes = True
    plain.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.28, 0.32, 0.26, 1)
    bpy.ops.mesh.primitive_plane_add(size=1, location=(10, 0, 0))
    ground = bpy.context.active_object
    ground.scale = (30, 10, 1)
    ground.data.materials.append(plain)
    cam_data = bpy.data.cameras.new("Cam")
    cam_data.lens = 32
    cam = bpy.data.objects.new("Cam", cam_data)
    bpy.context.collection.objects.link(cam)
    scene.camera = cam
    shots = [
        ("groundcover", (10, -12, 4.5), (10, 0, 0.5)),
        ("groundcover-plants", (2.3, -3.4, 1.15), (2.2, 0.15, 0.22)),
    ]
    for label, pos, target in shots:
        cam.location = Vector(pos)
        cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = os.path.join(SHOTS, label + ".png")
        bpy.ops.render.render(write_still=True)
        print("SHOT", scene.render.filepath)


if __name__ == "__main__":
    atlas = paint_atlas()
    mat = make_material(atlas)
    fern(mat)
    salal(mat)
    grass("GrassA", mat, 1, 0.55)
    grass("GrassB", mat, 2, 0.34)
    rock("RockA", mat, 0.55, 1)
    rock("RockB", mat, 1.5, 2)
    rock("RockC", mat, 2.8, 3)
    stump(mat)
    log(mat)
    export_glb()
    verify()
    try:
        render_views()
    except Exception as exc:
        print("RENDER FAILED", exc)
        sys.exit(0)
