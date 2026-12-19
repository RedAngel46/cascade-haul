// The valley: terrain, towns, roads, depots, fuel stations and forest.
// Everything is seeded, so every load builds the same world.
import * as THREE from "three"
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js"
import { createWater } from "./water.js"
import { makeWaterNormals } from "./atmosphere.js"
import { createForest } from "./forest.js"
import { createGroundCover } from "./groundcover.js"
import { roadMaterial, shoulderMaterial, roadRibbon, shoulderRibbon, guardrails, roundabout, APRON_IN, RING_OUT, ROAD_HALF, EDGE_W } from "./roads.js"
export { ROAD_HALF }
import { surfaceMaterial, terrainMaterial, addGrime } from "./surfaces.js"

export const SIZE = 3600, SEG = 360, HALF = SIZE / 2, STEP = SIZE / SEG
export const WATER = -3, HUB_R = 42, ISLAND_R = 12.9

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
export const lerp = (a, b, t) => a + (b - a) * t
export const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t) }
export function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// --- Noise -------------------------------------------------------------------

function hash(x, z) { const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453; return s - Math.floor(s) }
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf)
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1)
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
}
export function fbm(x, z, oct = 4) {
  let s = 0, amp = 0.5, f = 1
  for (let i = 0; i < oct; i++) { s += vnoise(x * f, z * f) * amp; amp *= 0.5; f *= 2.03 }
  return s
}

export const LAKE = { x: 1000, z: 1180, r: 290 }

function natural(x, z) {
  let h = (fbm(x * 0.0021, z * 0.0021) - 0.5) * 56 + (fbm(x * 0.011 + 9, z * 0.011 - 4) - 0.5) * 9
  const edge = Math.max(Math.abs(x), Math.abs(z))
  h += smooth((edge - 1380) / 340) * (120 + 170 * fbm(x * 0.0035 + 30, z * 0.0035 - 11))
  const a = Math.atan2(z - LAKE.z, x - LAKE.x)
  const dl = Math.hypot(x - LAKE.x, z - LAKE.z) - (LAKE.r + 30 * Math.sin(a * 3))
  return lerp(h, WATER - 9, smooth(1 - dl / 140))
}

// --- Towns and roads ----------------------------------------------------------

export const TOWNS = [
  { name: "Morton", x: 0, z: 0, depot: "Morton Timber Co.", state: "Washington" },
  { name: "Longview", x: 980, z: -420, depot: "Longview Paper Mill", state: "Washington" },
  { name: "Yakima", x: 1280, z: 430, depot: "Yakima Orchards", state: "Washington" },
  { name: "Aberdeen", x: 600, z: 900, depot: "Aberdeen Harbor Freight", state: "Washington" },
  { name: "Tacoma", x: -820, z: 660, depot: "Tacoma Steel Works", state: "Washington" },
  { name: "Enumclaw", x: -700, z: -880, depot: "Enumclaw Dairy", state: "Washington" },
]
// Your region: the home town you picked on the US map and its five nearest towns take these six
// places (saved in this browser; see main.js). Until the whole country is drivable, this is the patch
// of America you haul in.
export const REGION_KEY = "cascade-haul-region"
try {
  const r = JSON.parse(localStorage.getItem(REGION_KEY))
  if (Array.isArray(r) && r.length === TOWNS.length) r.forEach((t, i) => Object.assign(TOWNS[i], { name: t.name, depot: t.depot, state: t.state }))
} catch { /* no region saved: Washington */ }
const LINKS = [[0, 1], [1, 2], [2, 3], [3, 0], [0, 4], [4, 3], [0, 5], [5, 1]]

for (const t of TOWNS) {
  let s = 0, n = 0
  for (let r = 0; r <= 90; r += 30) for (let a = 0; a < 6.28; a += 0.8) { s += natural(t.x + Math.cos(a) * r, t.z + Math.sin(a) * r); n++ }
  t.y = Math.max(WATER + 3, s / n)
}

const R = rng(1216)
const GRADE = 0.065

export const EDGES = LINKS.map(([a, b]) => {
  const A = TOWNS[a], B = TOWNS[b]
  const dx = B.x - A.x, dz = B.z - A.z, L = Math.hypot(dx, dz), nx = -dz / L, nz = dx / L
  const ctrl = [new THREE.Vector3(A.x, 0, A.z)]
  for (const f of [0.25, 0.5, 0.75]) {
    const off = (R() - 0.5) * 150
    ctrl.push(new THREE.Vector3(A.x + dx * f + nx * off, 0, A.z + dz * f + nz * off))
  }
  ctrl.push(new THREE.Vector3(B.x, 0, B.z))
  const curve = new THREE.CatmullRomCurve3(ctrl, false, "centripetal")
  const n = Math.ceil(curve.getLength() / 4)
  const pts = curve.getSpacedPoints(n).map((p) => ({ x: p.x, z: p.z, y: natural(p.x, p.z) }))
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z))
  const len = cum[cum.length - 1]
  // Smooth the profile, pin the ends to the town squares, keep it above water, then cap the grade.
  for (let pass = 0; pass < 4; pass++) {
    const ys = pts.map((p) => p.y)
    for (let i = 0; i < pts.length; i++) {
      let s = 0, c = 0
      for (let k = Math.max(0, i - 15); k <= Math.min(pts.length - 1, i + 15); k++) { s += ys[k]; c++ }
      pts[i].y = s / c
    }
  }
  const pinned = (i) => cum[i] < HUB_R + 4 || len - cum[i] < HUB_R + 4
  for (let i = 0; i < pts.length; i++) {
    const wA = smooth(1 - (cum[i] - HUB_R) / 160), wB = smooth(1 - (len - cum[i] - HUB_R) / 160)
    pts[i].y = Math.max(WATER + 2.5, lerp(lerp(pts[i].y, B.y, wB), A.y, wA))
    if (pinned(i)) pts[i].y = cum[i] < len / 2 ? A.y : B.y
  }
  for (let it = 0; it < 6; it++) {
    for (let i = 1; i < pts.length; i++) if (!pinned(i)) { const g = GRADE * (cum[i] - cum[i - 1]); pts[i].y = clamp(pts[i].y, pts[i - 1].y - g, pts[i - 1].y + g) }
    for (let i = pts.length - 2; i >= 0; i--) if (!pinned(i)) { const g = GRADE * (cum[i + 1] - cum[i]); pts[i].y = clamp(pts[i].y, pts[i + 1].y - g, pts[i + 1].y + g) }
  }
  return { a, b, pts, cum, len }
})

/** Point on an edge at distance s from its start, with its unit tangent. */
export function edgePoint(e, s) {
  const { pts, cum } = EDGES[e]
  s = clamp(s, 0, cum[cum.length - 1])
  let lo = 0, hi = cum.length - 1
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m }
  const p = pts[lo], q = pts[hi], seg = cum[hi] - cum[lo] || 1, t = (s - cum[lo]) / seg
  const tx = (q.x - p.x) / seg, tz = (q.z - p.z) / seg
  return { x: lerp(p.x, q.x, t), y: lerp(p.y, q.y, t), z: lerp(p.z, q.z, t), tx, tz }
}

// Spatial grid of road segments for fast "nearest road" queries.
const CELL = 40, GN = Math.ceil(SIZE / CELL)
const roadGrid = new Map()
EDGES.forEach((E, e) => {
  for (let i = 0; i < E.pts.length - 1; i++) {
    const p = E.pts[i], q = E.pts[i + 1]
    const x0 = Math.floor((Math.min(p.x, q.x) + HALF) / CELL), x1 = Math.floor((Math.max(p.x, q.x) + HALF) / CELL)
    const z0 = Math.floor((Math.min(p.z, q.z) + HALF) / CELL), z1 = Math.floor((Math.max(p.z, q.z) + HALF) / CELL)
    for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
      const k = cz * GN + cx
      if (!roadGrid.has(k)) roadGrid.set(k, [])
      roadGrid.get(k).push(e, i)
    }
  }
})

export function nearestRoad(x, z, maxD = 60) {
  const r = Math.ceil(maxD / CELL), cx = Math.floor((x + HALF) / CELL), cz = Math.floor((z + HALF) / CELL)
  let bd = maxD * maxD, be = -1, bi = 0, bt = 0
  for (let j = cz - r; j <= cz + r; j++) for (let i = cx - r; i <= cx + r; i++) {
    const list = roadGrid.get(j * GN + i)
    if (!list) continue
    for (let k = 0; k < list.length; k += 2) {
      const E = EDGES[list[k]], p = E.pts[list[k + 1]], q = E.pts[list[k + 1] + 1]
      const sx = q.x - p.x, sz = q.z - p.z, l2 = sx * sx + sz * sz
      const t = clamp(((x - p.x) * sx + (z - p.z) * sz) / l2, 0, 1)
      const dx = x - p.x - sx * t, dz = z - p.z - sz * t, d2 = dx * dx + dz * dz
      if (d2 < bd) { bd = d2; be = list[k]; bi = list[k + 1]; bt = t }
    }
  }
  if (be < 0) return null
  const E = EDGES[be], p = E.pts[bi], q = E.pts[bi + 1]
  return { d: Math.sqrt(bd), e: be, i: bi, y: lerp(p.y, q.y, bt), s: lerp(E.cum[bi], E.cum[bi + 1], bt) }
}

// --- Town layout: depot yard, fuel pad, buildings -----------------------------

function rect(t, angle, radius, hu, hv) {
  const ux = Math.cos(angle), uz = Math.sin(angle)
  return { cx: t.x + ux * radius, cz: t.z + uz * radius, ux, uz, hu, hv, angle }
}
export function inRect(r, x, z, pad = 0) {
  const dx = x - r.cx, dz = z - r.cz
  return Math.abs(dx * r.ux + dz * r.uz) < r.hu + pad && Math.abs(-dx * r.uz + dz * r.ux) < r.hv + pad
}
const wrapA = (a) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)

TOWNS.forEach((t, ti) => {
  t.roads = []
  EDGES.forEach((E, e) => {
    if (E.a !== ti && E.b !== ti) return
    const p = edgePoint(e, E.a === ti ? 70 : E.len - 70)
    t.roads.push({ e, atStart: E.a === ti, angle: wrapA(Math.atan2(p.z - t.z, p.x - t.x)), to: E.a === ti ? E.b : E.a })
  })
  const biggestGap = (angles) => {
    const s = [...angles].sort((a, b) => a - b)
    let best = 0, at = 0
    s.forEach((a, i) => { const nx = i + 1 < s.length ? s[i + 1] : s[0] + Math.PI * 2; if (nx - a > best) { best = nx - a; at = a + (nx - a) / 2 } })
    return wrapA(at)
  }
  const depotA = biggestGap(t.roads.map((r) => r.angle))
  const fuelA = biggestGap([...t.roads.map((r) => r.angle), depotA])
  t.yard = rect(t, depotA, HUB_R + 28, 28, 22)
  t.bay = rect(t, depotA, HUB_R + 42, 11, 4.5)
  // Straight-in bay: beside the dock and further from the warehouse, so the cab fits in front.
  { const b = t.bay; t.bay2 = { ...b, cx: b.cx - b.uz * 12 - b.ux * 9, cz: b.cz + b.ux * 12 - b.uz * 9 } }
  t.warehouse = rect(t, depotA, HUB_R + 56 + 11, 10, 24)
  t.fuel = rect(t, fuelA, HUB_R + 15, 14, 15)
  // Truck Center: workshop in every town, dealer in every other town. The front is the apron you stop on.
  const svcA = biggestGap([...t.roads.map((r) => r.angle), depotA, fuelA])
  t.service = rect(t, svcA, HUB_R + 20, 20, 14)
  t.serviceShop = rect(t, svcA, HUB_R + 20 + 13, 7, 13)
  t.dealer = ti % 2 === 0
})

export function townAt(x, z, radius = 140) {
  let best = -1, bd = radius * radius
  TOWNS.forEach((t, i) => { const d = (x - t.x) ** 2 + (z - t.z) ** 2; if (d < bd) { bd = d; best = i } })
  return best
}

// --- Roadside places ------------------------------------------------------------
// Along each highway: a truck stop, weigh station, rest area or toll plaza. Lay-bys are paved
// rectangles beside the shoulder (u along the road, v away from it), following the road's height.
export const SITE_SIZE = { truckstop: [48, 24], weigh: [62, 11], rest: [55, 15], toll: [0, 0] }
export const SITE_KINDS = ["truckstop", "weigh", "rest", "toll", "rest", "toll", "truckstop", "weigh"]
export const SITES = []
EDGES.forEach((E, e) => {
  const kind = SITE_KINDS[e % SITE_KINDS.length], side = e % 2 ? 1 : -1
  const [hu, hv] = SITE_SIZE[kind]
  let best = E.len / 2, bc = Infinity
  for (let s = E.len * 0.3; s <= E.len * 0.7; s += 8) {
    const a = edgePoint(e, s - hu - 10), b = edgePoint(e, s + hu + 10), m = edgePoint(e, s)
    const bend = 1 - (a.tx * b.tx + a.tz * b.tz), climb = Math.abs(b.y - a.y) / (2 * hu + 20)
    const nx = m.tz * side, nz = -m.tx * side, d = ROAD_HALF + hv
    const low = natural(m.x + nx * d, m.z + nz * d) < WATER + 1 ? 1 : 0
    const cost = bend * 4000 + climb * 60 + low * 3 + Math.abs(s / E.len - 0.5)
    if (cost < bc) { bc = cost; best = s }
  }
  const m = edgePoint(e, best), nx = m.tz * side, nz = -m.tx * side
  const S = { id: SITES.length, kind, e, s: best, side, nx, nz, ux: m.tx, uz: m.tz, hu, hv, y: m.y, x: m.x, z: m.z,
    cx: m.x + nx * (ROAD_HALF + hv), cz: m.z + nz * (ROAD_HALF + hv) }
  S.angle = Math.atan2(S.uz, S.ux)
  // Site coordinates: u along the road, a away from it (a = 0 at the road's edge line + shoulder).
  S.at = (u, a) => { const v = side * (hv - a); return { x: S.cx + S.ux * u - S.uz * v, z: S.cz + S.uz * u + S.ux * v } }
  if (kind === "truckstop") {
    // The truck stop sits at one end, its shop away from the road; truck parking at the other end.
    const c = S.at(-20, hv)
    S.station = { cx: c.x, cz: c.z, ux: S.ux * side, uz: S.uz * side, hu: 14, hv: 15 }
    S.station.angle = Math.atan2(S.station.uz, S.station.ux)
  }
  if (kind === "weigh") { const c = S.at(0, 5.5); S.scale = { cx: c.x, cz: c.z, ux: S.ux, uz: S.uz, hu: 12, hv: 2.4 } }
  SITES.push(S)
})
/** Height of a lay-by slab at (x, z): the road's height alongside, plus the shoulder lift. */
export function siteY(S, x, z) { return edgePoint(S.e, S.s + (x - S.cx) * S.ux + (z - S.cz) * S.uz).y + 0.24 }
export function siteAt(x, z, pad = 0) {
  for (const S of SITES) if (S.hu && Math.abs(x - S.cx) < S.hu + S.hv + pad && Math.abs(z - S.cz) < S.hu + S.hv + pad && inRect(S, x, z, pad)) return S
  return null
}

// --- Terrain heights ------------------------------------------------------------

const N = SEG + 1
const PAD_FLAT = 11, PAD_EASE = 16   // ground raised around yard and fuel slabs (terrain grid is 10 m)
export const heights = new Float32Array(N * N)
{
  const rd = new Float32Array(N * N).fill(1e9), ry = new Float32Array(N * N)
  for (const E of EDGES) for (let i = 0; i < E.pts.length - 1; i++) {
    const p = E.pts[i], q = E.pts[i + 1], sx = q.x - p.x, sz = q.z - p.z, l2 = sx * sx + sz * sz
    const i0 = Math.max(0, Math.floor((Math.min(p.x, q.x) - 60 + HALF) / STEP)), i1 = Math.min(SEG, Math.ceil((Math.max(p.x, q.x) + 60 + HALF) / STEP))
    const j0 = Math.max(0, Math.floor((Math.min(p.z, q.z) - 60 + HALF) / STEP)), j1 = Math.min(SEG, Math.ceil((Math.max(p.z, q.z) + 60 + HALF) / STEP))
    for (let j = j0; j <= j1; j++) for (let ii = i0; ii <= i1; ii++) {
      const x = -HALF + ii * STEP, z = -HALF + j * STEP
      const t = clamp(((x - p.x) * sx + (z - p.z) * sz) / l2, 0, 1)
      const d = Math.hypot(x - p.x - sx * t, z - p.z - sz * t), k = j * N + ii
      if (d < rd[k]) { rd[k] = d; ry[k] = lerp(p.y, q.y, t) }
    }
  }
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const x = -HALF + i * STEP, z = -HALF + j * STEP, k = j * N + i
    let h = natural(x, z)
    for (const t of TOWNS) {
      const d = Math.hypot(x - t.x, z - t.z)
      if (d < 230) h = lerp(h, t.y - 0.3, smooth((230 - d) / 100))
    }
    if (rd[k] < 60) h = lerp(h, ry[k] - 0.25, smooth((60 - rd[k]) / 44))
    // Depot yards and fuel pads are slabs at town height + 0.3. The ground under and around them is
    // raised to just below the slab (fully within PAD_FLAT m of its edge, eased out over PAD_EASE m),
    // so the slab edge meets the ground instead of standing on a 0.6 m step. Never above a road.
    for (const t of TOWNS) for (const R of [t.yard, t.fuel, t.service]) {
      const dx = x - R.cx, dz = z - R.cz, u = Math.abs(dx * R.ux + dz * R.uz) - R.hu, v = Math.abs(-dx * R.uz + dz * R.ux) - R.hv
      const out = Math.hypot(Math.max(u, 0), Math.max(v, 0))
      if (out < PAD_FLAT + PAD_EASE) {
        let target = t.y + 0.28
        if (rd[k] < ROAD_HALF + 4) target = Math.min(target, ry[k] + 0.22)
        h = lerp(h, target, smooth((PAD_FLAT + PAD_EASE - out) / PAD_EASE))
      }
    }
    for (const S of SITES) {
      if (!S.hu) continue
      const dx = x - S.cx, dz = z - S.cz, u = Math.abs(dx * S.ux + dz * S.uz) - S.hu, v = Math.abs(-dx * S.uz + dz * S.ux) - S.hv
      const out = Math.hypot(Math.max(u, 0), Math.max(v, 0))
      if (out < PAD_FLAT + PAD_EASE) h = lerp(h, siteY(S, x, z) - 0.03, smooth((PAD_FLAT + PAD_EASE - out) / PAD_EASE))
    }
    heights[k] = h
  }
}

/** Height of the terrain mesh itself (same triangles as the rendered grid). */
export function terrainAt(x, z) {
  const fx = clamp((x + HALF) / STEP, 0, SEG - 0.001), fz = clamp((z + HALF) / STEP, 0, SEG - 0.001)
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j
  const a = heights[j * N + i], b = heights[j * N + i + 1], c = heights[(j + 1) * N + i], d = heights[(j + 1) * N + i + 1]
  return u + v < 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v)
}

/** What a wheel at (x, z) stands on. */
export function groundAt(x, z) {
  for (const t of TOWNS) {
    const dx = x - t.x, dz = z - t.z, d2 = dx * dx + dz * dz
    if (d2 > 160 * 160) continue
    if (d2 < HUB_R * HUB_R) return { y: t.y + 0.32, paved: true, src: "hub" }
    if (inRect(t.yard, x, z)) return { y: t.y + 0.3, paved: true, src: "yard" }
    if (inRect(t.fuel, x, z)) return { y: t.y + 0.3, paved: true, src: "fuel" }
    if (inRect(t.service, x, z)) return { y: t.y + 0.3, paved: true, src: "service" }
  }
  const S = siteAt(x, z)
  if (S) return { y: siteY(S, x, z), paved: true, src: S.kind }
  const r = nearestRoad(x, z, ROAD_HALF + 4)
  if (r && r.d < ROAD_HALF + 1.6) return { y: r.y + (r.d < ROAD_HALF ? 0.3 : 0.24), paved: true, src: r.d < ROAD_HALF ? "road" : "shoulder" }
  const h = terrainAt(x, z)
  // The embankment (roads.js shoulderRibbon): from the shoulder edge it falls 0.75 m over 2.2 m.
  if (r && r.d < ROAD_HALF + 3.8) {
    const bank = r.y + 0.24 - 0.75 * (r.d - (ROAD_HALF + 1.6)) / 2.2
    if (bank > h) return { y: bank, paved: false, src: "embankment" }
  }
  return { y: Math.max(h, WATER - 0.6), paved: false, wet: h < WATER - 0.2, deep: h < WATER - 1.2, src: "terrain" }
}

// --- Routing (6 towns, so Floyd–Warshall is plenty) ----------------------------

const T = TOWNS.length
export const DIST = Array.from({ length: T }, (_, i) => Array.from({ length: T }, (_, j) => (i === j ? 0 : Infinity)))
const NEXT = Array.from({ length: T }, () => Array(T).fill(-1))
EDGES.forEach((E) => { DIST[E.a][E.b] = DIST[E.b][E.a] = E.len; NEXT[E.a][E.b] = E.b; NEXT[E.b][E.a] = E.a })
for (let i = 0; i < T; i++) NEXT[i][i] = i
for (let k = 0; k < T; k++) for (let i = 0; i < T; i++) for (let j = 0; j < T; j++)
  if (DIST[i][k] + DIST[k][j] < DIST[i][j]) { DIST[i][j] = DIST[i][k] + DIST[k][j]; NEXT[i][j] = NEXT[i][k] }

export function townPath(a, b) { const p = [a]; while (a !== b) { a = NEXT[a][b]; p.push(a) } return p }
export function edgeBetween(a, b) { return EDGES.findIndex((E) => (E.a === a && E.b === b) || (E.a === b && E.b === a)) }

/** GPS: remaining distance and the polyline to follow from (x, z) to town `dest`. */
export function route(x, z, dest) {
  const D = TOWNS[dest]
  const ti = townAt(x, z, 90)
  let start, lead = [], dist = 0
  if (ti >= 0) start = ti
  else {
    const r = nearestRoad(x, z, 400)
    if (!r) { start = townAt(x, z, 1e6); dist = Math.hypot(x - TOWNS[start].x, z - TOWNS[start].z) }
    else {
      const E = EDGES[r.e], viaA = r.s + DIST[E.a][dest], viaB = E.len - r.s + DIST[E.b][dest]
      start = viaA < viaB ? E.a : E.b
      dist = (viaA < viaB ? r.s : E.len - r.s) + r.d
      const s0 = r.s, s1 = viaA < viaB ? 0 : E.len
      for (let k = 0; k <= 24; k++) lead.push(edgePoint(r.e, lerp(s0, s1, k / 24)))
    }
  }
  const towns = townPath(start, dest), line = [...lead]
  for (let k = 0; k < towns.length - 1; k++) {
    const e = edgeBetween(towns[k], towns[k + 1]), E = EDGES[e]
    const pts = E.a === towns[k] ? E.pts : [...E.pts].reverse()
    for (let i = 0; i < pts.length; i += 3) line.push(pts[i])
    dist += E.len
  }
  line.push({ x: D.x, z: D.z }, { x: D.bay.cx, z: D.bay.cz })
  if (ti === dest) dist = Math.hypot(x - D.bay.cx, z - D.bay.cz)
  const nextTown = towns.length > 1 ? towns[1] : dest
  return { dist, line, next: ti >= 0 ? nextTown : start, inTown: ti }
}

// --- Canvas textures ---------------------------------------------------------------

// Truck stop layout in the station's own frame (x = out from the square along the lanes, z = across).
export const STATION = {
  canopy: { w: 16, d: 17, h: 5.6 },
  islands: [-3.6, 3.6],
  columns: [[-4.2, -3.6], [4.2, -3.6], [-4.2, 3.6], [4.2, 3.6]],
  shop: { x: 2, z: -12.4, w: 15, d: 5, h: 4.2 },
  sign: { x: -11.5, z: 12.5 },
}
export function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement("canvas")
  c.width = w; c.height = h
  draw(c.getContext("2d"), w, h)
  const tex = new THREE.CanvasTexture(c)
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}
function hex(c) {
  const n = c.replace("#", "")
  return [parseInt(n.slice(0, 2), 16), parseInt(n.slice(2, 4), 16), parseInt(n.slice(4, 6), 16)]
}
function shade(c, k) {
  const [r, g, b] = hex(c)
  const f = (v) => Math.max(0, Math.min(255, Math.round(v * k)))
  return `rgb(${f(r)},${f(g)},${f(b)})`
}
/** One repeating bay of a wall: siding or brick, with a framed window. */
function facade(g, w, h, base, brick, rnd) {
  if (brick) {
    g.fillStyle = "#6d5a52"; g.fillRect(0, 0, w, h)
    const bh = 14, bw = 32
    for (let row = 0, y = 0; y < h; y += bh, row++) {
      const off = row % 2 ? bw / 2 : 0
      for (let x = -bw; x < w; x += bw) {
        const k = 0.82 + rnd() * 0.28
        g.fillStyle = shade(base, k)
        g.fillRect(x + off + 1, y + 1, bw - 2, bh - 2)
      }
    }
  } else {
    g.fillStyle = base; g.fillRect(0, 0, w, h)
    for (let y = 0; y < h; y += 11) {
      g.fillStyle = shade(base, 0.86 + rnd() * 0.2)
      g.fillRect(0, y, w, 9)
      g.fillStyle = "rgba(0,0,0,0.18)"; g.fillRect(0, y + 9, w, 2)
    }
  }
  const wx = w * 0.22, wy = h * 0.28, ww = w * 0.56, wh = h * 0.46
  g.fillStyle = "#d9d4c8"; g.fillRect(wx - 6, wy - 6, ww + 12, wh + 18)
  g.fillStyle = "#1c2830"
  const grd = g.createLinearGradient(wx, wy, wx + ww, wy + wh)
  grd.addColorStop(0, "#8fb4c9"); grd.addColorStop(0.45, "#24343d"); grd.addColorStop(1, "#12181c")
  g.fillStyle = grd; g.fillRect(wx, wy, ww, wh)
  g.strokeStyle = "rgba(255,255,255,0.35)"; g.lineWidth = 2
  g.beginPath(); g.moveTo(wx, wy + wh * 0.35); g.lineTo(wx + ww * 0.55, wy); g.stroke()
  g.strokeStyle = "#efeae2"; g.lineWidth = 3
  g.beginPath(); g.moveTo(wx + ww / 2, wy); g.lineTo(wx + ww / 2, wy + wh); g.moveTo(wx, wy + wh / 2); g.lineTo(wx + ww, wy + wh / 2); g.stroke()
  g.fillStyle = shade(base, 0.7); g.fillRect(wx - 2, wy + wh + 6, ww + 4, 6)
}
function shingles(g, w, h, base) {
  g.fillStyle = shade(base, 0.7); g.fillRect(0, 0, w, h)
  const rh = 16, rw = 28
  for (let row = 0, y = 0; y < h; y += rh, row++) {
    const off = row % 2 ? rw / 2 : 0
    for (let x = -rw; x < w; x += rw) {
      g.fillStyle = shade(base, 0.75 + ((x + row) % 5) * 0.06)
      g.fillRect(x + off, y, rw - 1, rh - 1)
      g.fillStyle = "rgba(0,0,0,0.25)"; g.fillRect(x + off, y + rh - 2, rw, 2)
    }
  }
}
export function signTexture(lines, { bg = "#1f6b3a", fg = "#fff", w = 512, h = 256 } = {}) {
  return canvasTex(w, h, (g) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h)
    g.strokeStyle = fg; g.lineWidth = 8; g.strokeRect(10, 10, w - 20, h - 20)
    g.fillStyle = fg; g.textAlign = "center"; g.textBaseline = "middle"
    lines.forEach((l, i) => {
      g.font = `bold ${l.size || 64}px "Helvetica Neue", Arial, sans-serif`
      g.fillText(l.text, w / 2, (h / (lines.length + 1)) * (i + 1))
    })
  })
}

// --- Building the scene ---------------------------------------------------------------

export function buildWorld(scene, opts = {}) {
  const rnd = rng(77)
  const night = [] // [material, max emissive intensity]
  const obstacles = []
  const ogrid = new Map(), OC = 24, OGN = Math.ceil(SIZE / OC)
  const addObstacle = (o) => {
    obstacles.push(o)
    const r = o.r || Math.hypot(o.hu, o.hv)
    for (let j = Math.floor((o.z - r + HALF) / OC); j <= Math.floor((o.z + r + HALF) / OC); j++)
      for (let i = Math.floor((o.x - r + HALF) / OC); i <= Math.floor((o.x + r + HALF) / OC); i++) {
        const k = j * OGN + i
        if (!ogrid.has(k)) ogrid.set(k, [])
        ogrid.get(k).push(o)
      }
  }

  // Terrain mesh with vertex colours.
  const pos = new Float32Array(N * N * 3), col = new Float32Array(N * N * 3), splat = new Float32Array(N * N * 4)
  const grass = new THREE.Color("#5d7c3c"), grass2 = new THREE.Color("#7b8f45"), forestFloor = new THREE.Color("#3f5a2c")
  const rock = new THREE.Color("#7a7469"), snow = new THREE.Color("#eef2f5"), sand = new THREE.Color("#b8a77e"), c = new THREE.Color()
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, x = -HALF + i * STEP, z = -HALF + j * STEP, h = heights[k]
    pos[k * 3] = x; pos[k * 3 + 1] = h; pos[k * 3 + 2] = z
    const hx = heights[j * N + Math.min(SEG, i + 1)] - heights[j * N + Math.max(0, i - 1)]
    const hz = heights[Math.min(SEG, j + 1) * N + i] - heights[Math.max(0, j - 1) * N + i]
    const slope = Math.hypot(hx, hz) / (2 * STEP)
    const wF = smooth((fbm(x * 0.004 + 50, z * 0.004) - 0.45) * 5) * 0.7, wS = h < WATER + 1.8 ? smooth((WATER + 1.8 - h) / 1.5) : 0
    const wR = smooth((slope - 0.45) * 4), wN = smooth((h - 150 - fbm(x * 0.02, z * 0.02) * 40) / 25)
    c.copy(grass).lerp(grass2, fbm(x * 0.01, z * 0.01)).lerp(forestFloor, wF)
    c.lerp(sand, wS).lerp(rock, wR).lerp(snow, wN)
    col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b
    // Which scanned ground shows here (terrainMaterial): forest floor, rock, sand, snow.
    splat[k * 4] = wF; splat[k * 4 + 1] = wR; splat[k * 4 + 2] = wS; splat[k * 4 + 3] = wN
  }
  const idx = new Uint32Array(SEG * SEG * 6)
  let n = 0
  for (let j = 0; j < SEG; j++) for (let i = 0; i < SEG; i++) {
    const a = j * N + i, b = a + 1, cc = a + N, d = cc + 1
    idx[n++] = a; idx[n++] = cc; idx[n++] = b
    idx[n++] = b; idx[n++] = cc; idx[n++] = d
  }
  const tg = new THREE.BufferGeometry()
  tg.setAttribute("position", new THREE.BufferAttribute(pos, 3))
  tg.setAttribute("color", new THREE.BufferAttribute(col, 3))
  tg.setAttribute("splat", new THREE.BufferAttribute(splat, 4))
  tg.setIndex(new THREE.BufferAttribute(idx, 1))
  const uv = new Float32Array(N * N * 2)
  for (let k = 0; k < N * N; k++) { uv[k * 2] = pos[k * 3] / 24; uv[k * 2 + 1] = pos[k * 3 + 2] / 24 }
  tg.setAttribute("uv", new THREE.BufferAttribute(uv, 2))
  tg.computeVertexNormals()
  const terrain = new THREE.Mesh(tg, terrainMaterial())
  terrain.receiveShadow = true
  scene.add(terrain)

  // Water: the lake plus every low inlet and pond, so the 3D world matches the map.
  // Its depth comes from the terrain, one texel per terrain vertex, so the shallows show.
  const MAX_DEPTH = 8, depthData = new Uint8Array(N * N)
  for (let k = 0; k < N * N; k++) depthData[k] = Math.round(clamp((WATER - heights[k]) / MAX_DEPTH, 0, 1) * 255)
  const depthTex = new THREE.DataTexture(depthData, N, N, THREE.RedFormat, THREE.UnsignedByteType)
  depthTex.magFilter = depthTex.minFilter = THREE.LinearFilter
  depthTex.needsUpdate = true
  const water = createWater({ size: SIZE, level: WATER, depth: depthTex, grid: { half: HALF, step: STEP, n: N }, maxDepth: MAX_DEPTH, normals: makeWaterNormals() })
  scene.add(water.mesh)

  // Roads: scanned asphalt with painted lines, gravel shoulders on a low embankment, and
  // guardrails wherever the ground falls away or water is close (roads.js).
  const roadMat = roadMaterial(), shoulderMat = shoulderMaterial()
  for (const E of EDGES) {
    const road = new THREE.Mesh(roadRibbon(E, HUB_R - 16, E.len - HUB_R + 16, ROAD_HALF, 0.3, HUB_R), roadMat)
    const sh = new THREE.Mesh(shoulderRibbon(E, HUB_R - 16, E.len - HUB_R + 16, ROAD_HALF + 1.6, 0.24), shoulderMat)
    road.receiveShadow = sh.receiveShadow = true
    scene.add(road, sh)
  }
  const rails = guardrails(EDGES, terrainAt, WATER, HUB_R, undefined, undefined,
    (e, side, s) => SITES.some((S) => S.e === e && Math.abs(s - S.s) < (S.hu || 40) + 25 && (S.kind === "toll" || S.side === side)))
  scene.add(rails)

  // Shared props.
  // Yards are asphalt with painted stalls; fuel pads are concrete.
  const yardMat = surfaceMaterial("asphalt", { tile: 5, color: "#8f8f8f", macro: 0.18, key: "yard", polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
  const padMat = surfaceMaterial("concrete", { tile: 3, color: "#bdb9b0", macro: 0.12, key: "pad", polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
  const stallTex = canvasTex(512, 512, (g, w, h) => {
    g.clearRect(0, 0, w, h)
    g.strokeStyle = "#efe6b0"; g.lineWidth = 6
    for (let i = 0; i <= 8; i++) { g.beginPath(); g.moveTo(0, (h / 8) * i); g.lineTo(w * 0.16, (h / 8) * i); g.stroke() }
  })
  const stallMat = new THREE.MeshStandardMaterial({ map: stallTex, transparent: true, depthWrite: false, roughness: 0.65, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
  const metalMat = new THREE.MeshStandardMaterial({ color: "#5d6266", roughness: 0.5, metalness: 0.6 })
  const darkMat = new THREE.MeshStandardMaterial({ color: "#2b2d30", roughness: 0.7 })
  const bulbMat = new THREE.MeshStandardMaterial({ color: "#fff3cf", emissive: "#ffd98a", emissiveIntensity: 0 })
  night.push([bulbMat, 4])
  const signs = []
  // --- Truck stop ---------------------------------------------------------------------------------
  const stationMats = (() => {
    const white = new THREE.MeshStandardMaterial({ color: "#eeece6", roughness: 0.45, metalness: 0.1 })
    const fascia = new THREE.MeshStandardMaterial({ roughness: 0.4, emissive: "#ffffff", emissiveIntensity: 0, map: canvasTex(1024, 64, (g, w, h) => {
      g.fillStyle = "#f4f2ec"; g.fillRect(0, 0, w, h)
      g.fillStyle = "#1d5c8f"; g.fillRect(0, h * 0.62, w, h * 0.22)
      g.fillStyle = "#e0a419"; g.fillRect(0, h * 0.84, w, h * 0.08)
      g.fillStyle = "#1d5c8f"; g.font = "bold 34px Arial"; g.textAlign = "center"
      for (const x of [0.25, 0.75]) g.fillText("DIESEL  ·  FUEL  ·  24 HRS", w * x, h * 0.5)
    }) })
    night.push([fascia, 0.25])
    const under = new THREE.MeshStandardMaterial({ color: "#d9d9d6", roughness: 0.7 })
    const panel = new THREE.MeshStandardMaterial({ color: "#fffaf0", emissive: "#fff4dc", emissiveIntensity: 0.15 })
    night.push([panel, 3.5])
    const curb = surfaceMaterial("concrete", { tile: 2, color: "#d8d4ca", macro: 0.1, key: "island" })
    const bollard = new THREE.MeshStandardMaterial({ color: "#f2c21b", roughness: 0.5 })
    const pumpBody = new THREE.MeshStandardMaterial({ color: "#f1f0ec", roughness: 0.35, metalness: 0.05 })
    const pumpDark = new THREE.MeshStandardMaterial({ color: "#26292c", roughness: 0.55 })
    const hose = new THREE.MeshStandardMaterial({ color: "#121314", roughness: 0.7 })
    const pumpFace = new THREE.MeshStandardMaterial({ roughness: 0.3, emissive: "#ffffff", emissiveIntensity: 0.05, map: canvasTex(256, 512, (g, w, h) => {
      g.fillStyle = "#f1f0ec"; g.fillRect(0, 0, w, h)
      g.fillStyle = "#1d5c8f"; g.fillRect(0, 0, w, h * 0.16)
      g.fillStyle = "#fff"; g.font = "bold 40px Arial"; g.textAlign = "center"; g.fillText("DIESEL", w / 2, h * 0.11)
      g.fillStyle = "#101418"; g.fillRect(w * 0.1, h * 0.2, w * 0.8, h * 0.26)
      g.fillStyle = "#7dff9a"; g.font = "bold 34px monospace"; g.textAlign = "right"
      g.fillText("0.000", w * 0.84, h * 0.28); g.fillText("$0.00", w * 0.84, h * 0.36); g.fillText("3.80", w * 0.84, h * 0.44)
      g.fillStyle = "#2b3034"; g.fillRect(w * 0.3, h * 0.52, w * 0.4, h * 0.14)
      for (let i = 0; i < 12; i++) { g.fillStyle = "#5c6368"; g.fillRect(w * 0.33 + (i % 3) * w * 0.12, h * 0.535 + Math.floor(i / 3) * h * 0.03, w * 0.09, h * 0.022) }
      g.fillStyle = "#e0a419"; g.fillRect(0, h * 0.94, w, h * 0.06)
    }) })
    night.push([pumpFace, 0.5])
    const glass = new THREE.MeshStandardMaterial({ color: "#20303a", roughness: 0.08, metalness: 0.4, emissive: "#ffe9c0", emissiveIntensity: 0 })
    night.push([glass, 0.6])
    const shopWall = new THREE.MeshStandardMaterial({ color: "#b9ad99", roughness: 0.85, map: canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#b9ad99"; g.fillRect(0, 0, w, h)
      for (let y = 0; y < h; y += 16) for (let x = (y / 16) % 2 ? 0 : 16; x < w; x += 32) { g.fillStyle = "rgba(60,40,20,0.08)"; g.fillRect(x, y, 30, 14) }
    }) })
    shopWall.map.wrapS = shopWall.map.wrapT = THREE.RepeatWrapping; shopWall.map.repeat.set(4, 1)
    const priceSign = new THREE.MeshStandardMaterial({ roughness: 0.4, emissive: "#ffffff", emissiveIntensity: 0, map: canvasTex(256, 512, (g, w, h) => {
      g.fillStyle = "#1d5c8f"; g.fillRect(0, 0, w, h)
      g.fillStyle = "#fff"; g.font = "bold 54px Arial"; g.textAlign = "center"; g.fillText("FUEL", w / 2, h * 0.14)
      g.fillStyle = "#e0a419"; g.fillRect(0, h * 0.19, w, h * 0.025)
      const row = (y, name, price) => { g.fillStyle = "#101418"; g.fillRect(w * 0.06, y, w * 0.88, h * 0.16); g.fillStyle = "#fff"; g.font = "bold 26px Arial"; g.textAlign = "left"; g.fillText(name, w * 0.1, y + h * 0.1); g.fillStyle = "#ff5a3c"; g.font = "bold 50px monospace"; g.textAlign = "right"; g.fillText(price, w * 0.9, y + h * 0.115) }
      row(h * 0.26, "DIESEL", "3.80"); row(h * 0.45, "REG", "3.29"); row(h * 0.64, "DEF", "3.49")
      g.fillStyle = "#fff"; g.font = "bold 23px Arial"; g.textAlign = "center"; g.fillText("TRUCKS WELCOME", w / 2, h * 0.92)
    }) })
    night.push([priceSign, 0.7])
    // Night light pool on the pad under the canopy (cheaper than real lights in every town).
    const pool = new THREE.MeshStandardMaterial({ color: "#000", transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      emissive: "#ffe8c4", emissiveIntensity: 0, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
      emissiveMap: canvasTex(128, 128, (g, w, h) => { const r = g.createRadialGradient(w / 2, h / 2, 4, w / 2, h / 2, w / 2); r.addColorStop(0, "#fff"); r.addColorStop(0.55, "#bbb"); r.addColorStop(1, "#000"); g.fillStyle = r; g.fillRect(0, 0, w, h) }) })
    night.push([pool, 0.55])
    return { pool, white, fascia, under, panel, curb, bollard, pumpBody, pumpDark, hose, pumpFace, glass, shopWall, priceSign }
  })()
  const barkMap = canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = "#6a4a30"; g.fillRect(0, 0, w, h)
    const r = rng(4)
    for (let x = 0; x < w; x += 7) {
      g.strokeStyle = r() > 0.5 ? "#3d2818" : "#8a6844"
      g.beginPath(); g.moveTo(x, 0)
      for (let y = 0; y < h; y += 16) g.lineTo(x + (r() - 0.5) * 4, y)
      g.stroke()
    }
  })
  barkMap.wrapS = barkMap.wrapT = THREE.RepeatWrapping
  const barkMat = new THREE.MeshStandardMaterial({ map: barkMap, roughness: 0.95 })
  const needleMap = canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = "#1e3d24"; g.fillRect(0, 0, w, h)
    const r = rng(6)
    for (let i = 0; i < 1800; i++) {
      g.strokeStyle = r() > 0.45 ? "#3f6b34" : "#16301c"
      g.beginPath(); const x = r() * w, y = r() * h
      g.moveTo(x, y); g.lineTo(x + 2, y + 5); g.stroke()
    }
  })
  needleMap.wrapS = needleMap.wrapT = THREE.RepeatWrapping
  const townTreeMat = new THREE.MeshStandardMaterial({ map: needleMap, color: "#d5e6c8", roughness: 0.85 })

  const wallTex = (base, seed, brick) => {
    const r2 = rng(seed)
    const map = canvasTex(256, 256, (g, w, h) => facade(g, w, h, base, brick, r2))
    const emis = canvasTex(256, 256, (g, w, h) => {
      g.fillStyle = "#000"; g.fillRect(0, 0, w, h)
      if (r2() < 0.72) { g.fillStyle = "#ffd59a"; g.fillRect(w * 0.22, h * 0.28, w * 0.56, h * 0.46) }
    }, false)
    for (const t of [map, emis]) t.wrapS = t.wrapT = THREE.RepeatWrapping
    const m = new THREE.MeshStandardMaterial({ map, emissiveMap: emis, emissive: "#ffffff", emissiveIntensity: 0, roughness: brick ? 0.82 : 0.72 })
    night.push([m, 0.85])
    return m
  }
  const walls = [
    ["#c9b8a0", false], ["#8d4a3a", true], ["#d8d0c0", false], ["#a8846a", true],
    ["#7f8f78", false], ["#c4a57a", false], ["#b7a090", true],
  ].map(([b, brick], i) => wallTex(b, i + 20, brick))
  // Walls stand 3 m into the ground (box uv: 3.4 m per v), so the ground meets them near v 0.88.
  for (const w of walls) addGrime(w, { amount: 0.75, groundV: 0.88, bandV: 0.3 })
  const roofMats = ["#4a3b35", "#3e4650", "#5a3a2c", "#40453a"].map((c) => {
    const map = canvasTex(256, 256, (g, w, h) => shingles(g, w, h, c))
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    return new THREE.MeshStandardMaterial({ map, roughness: 0.86 })
  })
  const flatRoofMap = canvasTex(256, 256, (g, w, h) => shingles(g, w, h, "#6a6c6e"))
  flatRoofMap.wrapS = flatRoofMap.wrapT = THREE.RepeatWrapping
  const flatRoof = new THREE.MeshStandardMaterial({ map: flatRoofMap, roughness: 0.9 })

  const boxUV = (geo, w, h, d) => {
    const uvA = geo.attributes.uv, dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]]
    for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
      const k = f * 4 + v
      uvA.setXY(k, uvA.getX(k) * dims[f][0] / 4.5, uvA.getY(k) * dims[f][1] / 3.4)
    }
  }
  const building = (x, z, rot, w, d, h, kind) => {
    const y = terrainAt(x, z)
    const g = new THREE.BoxGeometry(w, h + 3, d)
    boxUV(g, w, h + 3, d)
    const wall = walls[Math.floor(rnd() * walls.length)]
    const m = new THREE.Mesh(g, [wall, wall, flatRoof, flatRoof, wall, wall])
    m.position.set(x, y + (h + 3) / 2 - 3, z)
    m.rotation.y = rot
    m.castShadow = m.receiveShadow = true
    scene.add(m)
    if (kind === "house") {
      const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.SQRT1_2, 1, 4, 1).rotateY(Math.PI / 4), roofMats[Math.floor(rnd() * roofMats.length)])
      roof.scale.set(w * 1.12, 2.6 + rnd() * 1.4, d * 1.12)
      roof.position.set(x, y + h + 1.4, z)
      roof.rotation.y = rot
      roof.castShadow = true
      scene.add(roof)
    }
    addObstacle({ x, z, ux: Math.cos(rot), uz: -Math.sin(rot), hu: w / 2, hv: d / 2 })
  }

  const lampPos = []
  TOWNS.forEach((t, ti) => {
    // The roundabout (roads.js), with openings for each road, the depot yard and the fuel pad.
    const mouths = t.roads.map((rd) => {
      const E = EDGES[rd.e], p = edgePoint(rd.e, rd.atStart ? 36 : E.len - 36), out = rd.atStart ? 1 : -1
      return { x: p.x, z: p.z, tx: p.tx * out, tz: p.tz * out, half: ROAD_HALF, road: true }
    })
    for (const [R, half] of [[t.yard, 12], [t.fuel, 10], [t.service, 10]]) mouths.push({ x: R.cx, z: R.cz, tx: R.ux, tz: R.uz, half, road: false })
    const ra = roundabout(t, mouths, HUB_R, signTexture)
    scene.add(ra.group)
    for (const o of ra.solids) addObstacle(o)
    night.push(...ra.glow)
    addObstacle({ x: t.x, z: t.z, r: ISLAND_R })
    for (const [geo, mat] of [[TREE.trunk, barkMat], [TREE.crown, townTreeMat]]) {
      const big = new THREE.Mesh(geo, mat)
      big.scale.setScalar(2.2); big.position.set(t.x, t.y + 1.45, t.z); big.castShadow = true
      scene.add(big)
    }
    // String lights on the town tree.
    const lightsGeo = new THREE.SphereGeometry(0.16, 6, 4)
    const palette = ["#ff4a3d", "#ffd23d", "#46b5ff", "#7dff6a", "#ff7ad9"]
    palette.forEach((colr, pi) => {
      const mat = new THREE.MeshStandardMaterial({ color: colr, emissive: colr, emissiveIntensity: 0.4 })
      night.push([mat, 3, 0.4])
      const im = new THREE.InstancedMesh(lightsGeo, mat, 26)
      const mtx = new THREE.Matrix4()
      for (let k = 0; k < 26; k++) {
        const hh = 2 + ((k * 5 + pi) / 130) * 12, rr = (1 - (hh - 1) / 15) * 4.6 + 0.2, a = k * 2.4 + pi * 1.3
        mtx.makeTranslation(t.x + Math.cos(a) * rr, t.y + 1.45 + hh, t.z + Math.sin(a) * rr)
        im.setMatrixAt(k, mtx)
      }
      scene.add(im)
    })

    // Depot yard, loading bay and warehouse.
    const Y = t.yard
    const yard = new THREE.Mesh(new THREE.PlaneGeometry(Y.hu * 2, Y.hv * 2).rotateX(-Math.PI / 2), yardMat)
    yard.position.set(Y.cx, t.y + 0.3, Y.cz); yard.rotation.y = -Y.angle; yard.receiveShadow = true
    const stalls = new THREE.Mesh(yard.geometry, stallMat)
    stalls.position.copy(yard.position); stalls.position.y += 0.01; stalls.rotation.y = -Y.angle; stalls.receiveShadow = true
    scene.add(yard, stalls)
    const B = t.bay
    // Lit paint (not self-lit), with a faint glow at night so the bay stays findable.
    const bayTex = canvasTex(64, 128, (g, w, h) => { g.strokeStyle = "#ffd23d"; g.lineWidth = 5; g.strokeRect(3, 3, w - 6, h - 6) })
    bayTex.rotation = Math.PI / 2; bayTex.center.set(0.5, 0.5)
    const bayMat = new THREE.MeshStandardMaterial({ map: bayTex, emissiveMap: bayTex, emissive: "#ffffff", emissiveIntensity: 0, roughness: 0.8,
      transparent: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
    night.push([bayMat, 0.1])
    for (const R of [B, t.bay2]) {
      const bayLines = new THREE.Mesh(new THREE.PlaneGeometry(R.hu * 2, R.hv * 2).rotateX(-Math.PI / 2), bayMat)
      bayLines.position.set(R.cx, t.y + 0.31, R.cz); bayLines.rotation.y = -R.angle
      scene.add(bayLines)
    }
    const W = t.warehouse
    const wh = new THREE.Mesh(new THREE.BoxGeometry(W.hu * 2, 12, W.hv * 2), [
      new THREE.MeshStandardMaterial({ map: canvasTex(512, 256, (g, w, h) => {
        g.fillStyle = "#c7c3b8"; g.fillRect(0, 0, w, h)
        for (let x = 0; x < w; x += 12) { g.fillStyle = "rgba(0,0,0,0.07)"; g.fillRect(x, 0, 3, h) }
        g.fillStyle = "#1c4f7a"; g.fillRect(0, h * 0.06, w, h * 0.2)
        g.fillStyle = "#fff"; g.font = "bold 34px Arial"; g.textAlign = "center"; g.fillText(t.depot.toUpperCase(), w / 2, h * 0.2)
        for (let i = 0; i < 4; i++) { g.fillStyle = "#6f7479"; g.fillRect(40 + i * 120, h * 0.45, 80, h * 0.55); g.fillStyle = "rgba(0,0,0,0.25)"; for (let y = h * 0.45; y < h; y += 8) g.fillRect(40 + i * 120, y, 80, 2) }
      }), roughness: 0.8 }),
      flatRoof, flatRoof, flatRoof, flatRoof, flatRoof,
    ].map((m, i) => (i === 0 ? m : new THREE.MeshStandardMaterial({ color: i < 2 ? "#c7c3b8" : "#8d8b86", roughness: 0.85 }))))
    // Face 0 (+x local) looks back toward the town square.
    wh.material = [wh.material[1], wh.material[0], wh.material[2], wh.material[3], wh.material[4], wh.material[5]]
    wh.position.set(W.cx, t.y + 5.7, W.cz); wh.rotation.y = -W.angle
    wh.castShadow = wh.receiveShadow = true
    scene.add(wh)
    addObstacle({ x: W.cx, z: W.cz, ux: W.ux, uz: W.uz, hu: W.hu, hv: W.hv })
    const depotSign = roadSign([{ text: t.depot, size: 44 }], "#1c4f7a", "#fff", 9)
    depotSign.position.set(Y.cx - Y.uz * (Y.hv + 2) - Y.ux * (Y.hu - 6), t.y + 0.3, Y.cz + Y.ux * (Y.hv + 2) - Y.uz * (Y.hu - 6))
    depotSign.rotation.y = Math.atan2(-Y.ux, -Y.uz)
    scene.add(depotSign)

    // Truck Center: apron, workshop hall with two open bays, and a sign.
    {
      const R = t.service, S = t.serviceShop
      const apron = new THREE.Mesh(new THREE.PlaneGeometry(R.hu * 2, R.hv * 2).rotateX(-Math.PI / 2), yardMat)
      apron.position.set(R.cx, t.y + 0.3, R.cz); apron.rotation.y = -R.angle; apron.receiveShadow = true
      scene.add(apron)
      const front = canvasTex(512, 256, (g, w, h) => {
        g.fillStyle = "#d9d6cf"; g.fillRect(0, 0, w, h)
        g.fillStyle = t.dealer ? "#a3271f" : "#2b4f6e"; g.fillRect(0, 0, w, h * 0.24)
        g.fillStyle = "#fff"; g.font = "bold 28px Arial"; g.textAlign = "center"; g.fillText(t.dealer ? "TRUCK CENTER · SALES & SERVICE" : "TRUCK SERVICE", w / 2, h * 0.17)
        for (const x of [0.1, 0.55]) {
          g.fillStyle = "#1b1d20"; g.fillRect(w * x, h * 0.36, w * 0.35, h * 0.64)
          g.fillStyle = "#ffd23d"; g.fillRect(w * x - 6, h * 0.36, 6, h * 0.64); g.fillRect(w * (x + 0.35), h * 0.36, 6, h * 0.64)
        }
      })
      const wall = new THREE.MeshStandardMaterial({ color: "#d9d6cf", roughness: 0.85 })
      const hall = new THREE.Mesh(new THREE.BoxGeometry(S.hu * 2, 8, S.hv * 2), [wall, new THREE.MeshStandardMaterial({ map: front, roughness: 0.8 }), flatRoof, wall, wall, wall])
      hall.position.set(S.cx, t.y + 4.3, S.cz); hall.rotation.y = -S.angle
      hall.castShadow = hall.receiveShadow = true
      scene.add(hall)
      addObstacle({ x: S.cx, z: S.cz, ux: S.ux, uz: S.uz, hu: S.hu, hv: S.hv })
      const sign = roadSign([{ text: t.dealer ? "Truck Center" : "Truck Service", size: 44 }, { text: t.dealer ? "Sales · Repair · Upgrades" : "Repair · Upgrades", size: 30 }], t.dealer ? "#a3271f" : "#2b4f6e", "#fff", 7)
      sign.position.set(R.cx - R.uz * (R.hv + 2) - R.ux * (R.hu - 4), t.y + 0.3, R.cz + R.ux * (R.hv + 2) - R.uz * (R.hu - 4))
      sign.rotation.y = Math.atan2(-R.ux, -R.uz)
      scene.add(sign)
    }

    // Fuel station.
    const F = t.fuel
    const pad = new THREE.Mesh(new THREE.PlaneGeometry(F.hu * 2, F.hv * 2).rotateX(-Math.PI / 2), padMat)
    pad.position.set(F.cx, t.y + 0.3, F.cz); pad.rotation.y = -F.angle; pad.receiveShadow = true
    scene.add(pad)
    // A roadside truck stop: canopy over two pump islands, a shop and a price sign. Local frame:
    // x runs out from the square (lanes), z across them.
    const st = buildStation(t)
    st.position.set(F.cx, t.y + 0.3, F.cz); st.rotation.y = -F.angle
    scene.add(st)
    const toW = (lx, lz) => ({ x: F.cx + F.ux * lx - F.uz * lz, z: F.cz + F.uz * lx + F.ux * lz })
    for (const lz of STATION.islands) addObstacle({ ...toW(0, lz), ux: F.ux, uz: F.uz, hu: 4.75, hv: 0.65 })
    { const c = toW(STATION.shop.x, STATION.shop.z); addObstacle({ ...c, ux: F.ux, uz: F.uz, hu: STATION.shop.w / 2, hv: STATION.shop.d / 2 }) }
    { const c = toW(STATION.sign.x, STATION.sign.z); addObstacle({ ...c, r: 0.6 }) }

    // Lamps around the square.
    const busy = [...t.roads.map((r) => r.angle), Y.angle, F.angle]
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 7) {
      if (busy.some((b) => Math.abs(((a - b + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.32)) continue
      lampPos.push([t.x + Math.cos(a) * (HUB_R + 2.5), t.y, t.z + Math.sin(a) * (HUB_R + 2.5), a])
    }

    // Buildings: shops near the square, houses further out.
    const placed = []
    for (const [ring, kind] of [[HUB_R + 22, "shop"], [HUB_R + 46, "shop"], [HUB_R + 72, "house"], [HUB_R + 98, "house"]]) {
      for (let a = rnd() * 0.5; a < Math.PI * 2; ) {
        const w = kind === "shop" ? 12 + rnd() * 8 : 9 + rnd() * 4, d = kind === "shop" ? 10 + rnd() * 5 : 8 + rnd() * 3
        const h = kind === "shop" ? 6 + rnd() * 5 : 3.6 + rnd() * 1.2
        const x = t.x + Math.cos(a) * ring, z = t.z + Math.sin(a) * ring, rad = Math.hypot(w, d) / 2
        a += (w + 7) / ring
        if (rnd() < 0.18) continue
        const road = nearestRoad(x, z, 40)
        if (road && road.d < ROAD_HALF + 4 + rad) continue
        if ([t.yard, t.fuel, t.warehouse, t.service].some((r) => inRect(r, x, z, rad + 5))) continue
        if (placed.some((p) => Math.hypot(p[0] - x, p[1] - z) < p[2] + rad + 3)) continue
        if (terrainAt(x, z) < WATER + 1) continue
        placed.push([x, z, rad])
        building(x, z, -a + Math.PI / 2, w, d, h, kind)
      }
    }

    // Road signs where each road leaves town, and town name signs coming in.
    for (const r of t.roads) {
      const E = EDGES[r.e], dir = r.atStart ? 1 : -1, s = r.atStart ? HUB_R + 30 : E.len - HUB_R - 30
      const p = edgePoint(r.e, s), fx = p.tx * dir, fz = p.tz * dir
      const sign = roadSign([{ text: TOWNS[r.to].name, size: 60 }, { text: `${(E.len / 1609.34).toFixed(1)} mi  →`, size: 50 }])
      // Boards stand just off the shoulder, so they never overhang the road.
      const off = ROAD_HALF + 1.8 + 6.5 / 2
      sign.position.set(p.x - fz * off, p.y, p.z + fx * off)
      sign.rotation.y = Math.atan2(-fx, -fz)
      scene.add(sign)
      const s2 = r.atStart ? HUB_R + 80 : E.len - HUB_R - 80, q = edgePoint(r.e, s2), gx = -q.tx * dir, gz = -q.tz * dir
      const welcome = roadSign([{ text: t.name, size: 70 }], "#f4f1e8", "#1f3b2a", 6)
      welcome.position.set(q.x - gz * (ROAD_HALF + 1.8 + 3), q.y, q.z + gx * (ROAD_HALF + 1.8 + 3))
      welcome.rotation.y = Math.atan2(-gx, -gz)
      scene.add(welcome)
    }
  })

  // Sign posts are solid, like buildings and trees.
  for (const s of signs) {
    s.updateMatrixWorld(true)
    for (const px of [-s.userData.width / 3, s.userData.width / 3]) {
      const p = new THREE.Vector3(px, 0, -0.05).applyMatrix4(s.matrixWorld)
      addObstacle({ x: p.x, z: p.z, r: 0.2 })
    }
  }

  function buildStation() {
    const M = stationMats, g = new THREE.Group(), box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; g.add(o); return o }
    // Canopy: deck, fascia band and recessed light panels underneath.
    const C = STATION.canopy
    box(C.w, 0.5, C.d, M.under, 0, C.h + 0.25, 0)
    box(C.w + 0.3, 1.1, 0.15, M.fascia, 0, C.h + 0.35, C.d / 2 + 0.08); box(C.w + 0.3, 1.1, 0.15, M.fascia, 0, C.h + 0.35, -C.d / 2 - 0.08).rotation.y = Math.PI
    box(0.15, 1.1, C.d + 0.3, M.white, C.w / 2 + 0.08, C.h + 0.35, 0); box(0.15, 1.1, C.d + 0.3, M.white, -C.w / 2 - 0.08, C.h + 0.35, 0)
    for (let x = -C.w / 2 + 2.5; x < C.w / 2 - 1; x += 3.5) for (let z = -C.d / 2 + 2; z < C.d / 2 - 1; z += 3.4) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.9).rotateX(Math.PI / 2), M.panel); p.position.set(x, C.h - 0.01, z); g.add(p)
    }
    { const pl = new THREE.Mesh(new THREE.PlaneGeometry(C.w * 1.5, C.d * 1.5).rotateX(-Math.PI / 2), M.pool); pl.position.y = 0.03; pl.renderOrder = 2; g.add(pl) }
    for (const [x, z] of STATION.columns) { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, C.h, 12), M.white); c.position.set(x, C.h / 2, z); c.castShadow = true; g.add(c) }
    // Islands with two dispensers each, hoses and yellow bollards.
    for (const z of STATION.islands) {
      box(9.5, 0.2, 1.3, M.curb, 0, 0.1, z)
      for (const x of [-4.4, 4.4]) { const b = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 1.1, 10), M.bollard); b.position.set(x, 0.75, z); b.castShadow = true; g.add(b) }
      for (const x of [-2.2, 2.2]) {
        box(0.9, 0.35, 0.7, M.pumpDark, x, 0.37, z)
        const body = box(0.85, 1.9, 0.62, M.pumpBody, x, 1.5, z)
        for (const side of [1, -1]) {
          const face = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 1.6), M.pumpFace); face.position.set(x, 1.55, z + side * 0.32); if (side < 0) face.rotation.y = Math.PI; g.add(face)
          box(0.08, 0.5, 0.14, M.pumpDark, x + 0.47, 1.4, z + side * 0.2)   // nozzle holster
          const h = new THREE.Mesh(new THREE.TorusGeometry(0.42, 0.025, 6, 16, Math.PI), M.hose); h.position.set(x + 0.48, 1.05, z + side * 0.2); h.rotation.set(0, Math.PI / 2, -Math.PI / 2); g.add(h)
        }
        box(0.95, 0.25, 0.7, M.white, x, 2.55, z)
        void body
      }
    }
    // Shop: brick walls, flat roof with an overhang, glass front facing the pumps.
    const S = STATION.shop
    box(S.w, S.h, S.d, [M.shopWall, M.shopWall, M.white, M.under, M.shopWall, M.shopWall], S.x, S.h / 2, S.z)
    box(S.w + 1.2, 0.35, S.d + 1.6, M.white, S.x, S.h + 0.17, S.z + 0.4)
    const front = Math.sign(-S.z)
    for (let x = S.x - S.w / 2 + 1.2; x < S.x + S.w / 2 - 1; x += 2.6) {
      const win = new THREE.Mesh(new THREE.PlaneGeometry(2.2, x > S.x - 1.5 && x < S.x + 1.2 ? 2.4 : 1.8), M.glass)
      win.position.set(x + 1.1, x > S.x - 1.5 && x < S.x + 1.2 ? 1.2 : 1.6, S.z + front * (S.d / 2 + 0.01)); if (front < 0) win.rotation.y = Math.PI; g.add(win)
    }
    const band = new THREE.Mesh(new THREE.PlaneGeometry(S.w, 0.9), M.fascia); band.position.set(S.x, S.h - 0.6, S.z + front * (S.d / 2 + 0.02)); if (front < 0) band.rotation.y = Math.PI; g.add(band)
    // Price sign on a pole by the entrance.
    const P = STATION.sign
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 7, 10), M.white); pole.position.set(P.x, 3.5, P.z); g.add(pole)
    // Faces point along the lanes, toward traffic coming from the square and from beyond.
    box(0.4, 4.6, 2.4, M.white, P.x, 9.2, P.z)
    for (const side of [1, -1]) { const f = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 4.4), M.priceSign); f.position.set(P.x + side * 0.21, 9.2, P.z); f.rotation.y = side * Math.PI / 2; g.add(f) }
    return g
  }

  function roadSign(lines, bg = "#1f6b3a", fg = "#fff", width = 6.5) {
    const g = new THREE.Group()
    g.userData.width = width
    const mat = new THREE.MeshStandardMaterial({ map: signTexture(lines, { bg, fg }), emissive: "#fff", emissiveIntensity: 0, roughness: 0.6 })
    night.push([mat, 0.22])
    const board = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 2), mat)
    board.position.y = 3.6
    const back = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 2), metalMat)
    back.rotation.y = Math.PI; back.position.y = 3.6
    g.add(board, back)
    for (const px of [-width / 3, width / 3]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 4, 6), metalMat); post.position.set(px, 2, -0.05); g.add(post) }
    g.traverse((o) => (o.castShadow = true))
    signs.push(g)
    return g
  }

  // --- Roadside places: truck stops, weigh stations, rest areas, toll plazas ----------------------
  const siteMovers = []   // toll gates and weigh-station lights, animated by updateSites
  {
    const paint = new THREE.MeshStandardMaterial({ color: "#f2efe4", roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 })
    const yellowPaint = new THREE.MeshStandardMaterial({ color: "#e8b923", roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 })
    const steel = new THREE.MeshStandardMaterial({ color: "#7d8287", roughness: 0.35, metalness: 0.8 })
    const scaleMat = surfaceMaterial("concrete", { tile: 2, color: "#9d9a93", macro: 0.1, key: "scale", polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
    const wood = new THREE.MeshStandardMaterial({ color: "#7a5636", roughness: 0.85 })
    const roofMat = new THREE.MeshStandardMaterial({ color: "#5d4636", roughness: 0.8 })
    const wallMat = stationMats.shopWall, white = stationMats.white, glass = stationMats.glass
    const red = new THREE.MeshStandardMaterial({ color: "#3a0a08", emissive: "#ff2a1a", emissiveIntensity: 0 })
    const green = new THREE.MeshStandardMaterial({ color: "#0a3a12", emissive: "#2aff5a", emissiveIntensity: 0 })
    const armMat = new THREE.MeshStandardMaterial({ map: canvasTex(256, 16, (g, w, h) => { for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? "#d81f1f" : "#ffffff"; g.fillRect((w / 8) * i, 0, w / 8, h) } }), roughness: 0.5 })
    // A patch of the lay-by between u0..u1 and a0..a1, bent to follow the slab's height.
    const patchOn = (S, u0, u1, a0, a1, mat, lift = 0.005) => {
      const nu = Math.max(1, Math.ceil((u1 - u0) / 3)), na = Math.max(1, Math.ceil((a1 - a0) / 3)), pos = [], idx = []
      for (let j = 0; j <= na; j++) for (let i = 0; i <= nu; i++) {
        const p = S.at(lerp(u0, u1, i / nu), lerp(a0, a1, j / na))
        pos.push(p.x, siteY(S, p.x, p.z) + lift, p.z)
      }
      for (let j = 0; j < na; j++) for (let i = 0; i < nu; i++) {
        const a = j * (nu + 1) + i, b = a + 1, c = a + nu + 1, d = c + 1
        idx.push(a, c, b, b, c, d)
      }
      const g = new THREE.BufferGeometry()
      g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals()
      if (g.attributes.normal.getY(0) < 0) { g.setIndex(idx.map((v, k) => idx[k - (k % 3) + [0, 2, 1][k % 3]])); g.computeVertexNormals() }
      const m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m); return m
    }
    // A prop standing on the lay-by at (u, a), turned to face along +u rotated by `turn`.
    const place = (S, obj, u, a, turn = 0) => {
      const p = S.at(u, a); obj.position.set(p.x, siteY(S, p.x, p.z), p.z); obj.rotation.y = -S.angle + turn; scene.add(obj); return p
    }
    const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; return o }
    // Approach signs 300 m before the place, on the right of the traffic heading toward it.
    const approachSigns = (S, lines, bg) => {
      for (const d of [1, -1]) {
        const p = edgePoint(S.e, S.s - d * 300), rx = -p.tz * d, rz = p.tx * d
        const sg = roadSign(lines, bg, "#fff", 7)
        sg.position.set(p.x + rx * (ROAD_HALF + 3), p.y, p.z + rz * (ROAD_HALF + 3)); sg.rotation.y = Math.atan2(-p.tx * d, -p.tz * d)
        scene.add(sg)
      }
    }
    // Small building: walls, roof, windows on the side facing the road.
    const building = (w, d, h, label) => {
      const g = new THREE.Group()
      g.add(box(w, h, d, wallMat, 0, h / 2, 0), box(w + 0.8, 0.3, d + 0.8, roofMat, 0, h + 0.15, 0))
      for (let x = -w / 2 + 1.2; x < w / 2 - 0.8; x += 2.2) { const win = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.1), glass); win.position.set(x + 0.4, h * 0.55, d / 2 + 0.01); g.add(win) }
      if (label) { const sgn = new THREE.Mesh(new THREE.PlaneGeometry(w * 0.8, 0.7), new THREE.MeshStandardMaterial({ map: signTexture([{ text: label, size: 60 }], { bg: "#1d5c8f", w: 512, h: 64 }), emissive: "#fff", emissiveIntensity: 0 })); night.push([sgn.material, 0.4]); sgn.position.set(0, h - 0.35, d / 2 + 0.02); g.add(sgn) }
      return g
    }
    const stripes = (S, u0, u1, every, a0, a1) => { for (let u = u0; u <= u1 + 0.01; u += every) patchOn(S, u - 0.08, u + 0.08, a0, a1, paint, 0.02) }

    for (const S of SITES) {
      if (S.kind !== "toll") {
        patchOn(S, -S.hu, S.hu, 0, S.hv * 2, yardMat)
      }
      if (S.kind === "truckstop") {
        const T = S.station, st = buildStation()
        const a = edgePoint(S.e, S.s - 20 * 1 - 8), b = edgePoint(S.e, S.s - 20 + 8)
        st.position.set(T.cx, siteY(S, T.cx, T.cz), T.cz); st.rotation.order = "YXZ"; st.rotation.y = -T.angle
        st.rotation.z = Math.atan2((b.y - a.y) * S.side, 16)
        scene.add(st)
        const toW = (lx, lz) => ({ x: T.cx + T.ux * lx - T.uz * lz, z: T.cz + T.uz * lx + T.ux * lz })
        for (const lz of STATION.islands) addObstacle({ ...toW(0, lz), ux: T.ux, uz: T.uz, hu: 4.75, hv: 0.65 })
        { const c = toW(STATION.shop.x, STATION.shop.z); addObstacle({ ...c, ux: T.ux, uz: T.uz, hu: STATION.shop.w / 2, hv: STATION.shop.d / 2 }) }
        { const c = toW(STATION.sign.x, STATION.sign.z); addObstacle({ ...c, r: 0.6 }) }
        stripes(S, 2, 44, 5, 22, 44)                  // truck parking, nose in
        patchOn(S, 0, 46, 20.6, 21, yellowPaint, 0.02)
        for (const u of [8, 24, 40]) { const p = S.at(u, 46); lampPos.push([p.x, siteY(S, p.x, p.z) - 0.3, p.z, S.angle + Math.PI / 2 * S.side]) }
        approachSigns(S, [{ text: "TRUCK STOP", size: 56 }, { text: "FUEL · FOOD · PARKING", size: 34 }], "#1d5c8f")
      }
      if (S.kind === "rest") {
        stripes(S, -40, 40, 4.5, 16, 28)
        patchOn(S, -42, 42, 15.6, 16, yellowPaint, 0.02)
        const wc = building(10, 6, 3.4, "REST AREA")
        place(S, wc, 0, 24.5, S.side > 0 ? Math.PI : 0)
        { const c = S.at(0, 24.5); addObstacle({ x: c.x, z: c.z, ux: S.ux, uz: S.uz, hu: 5.4, hv: 3.4 }) }
        for (const u of [-30, -22, 22, 30]) {
          const t = new THREE.Group()
          t.add(box(2.2, 0.08, 0.8, wood, 0, 0.75, 0), box(2.2, 0.06, 0.3, wood, 0, 0.45, 0.65), box(2.2, 0.06, 0.3, wood, 0, 0.45, -0.65))
          for (const x of [-0.9, 0.9]) t.add(box(0.08, 0.75, 1.6, wood, x, 0.38, 0))
          place(S, t, u, 25)
        }
        for (const u of [-36, -12, 12, 36]) { const p = S.at(u, 29); lampPos.push([p.x, siteY(S, p.x, p.z) - 0.3, p.z, S.angle + Math.PI / 2 * S.side]) }
        approachSigns(S, [{ text: "REST AREA", size: 60 }, { text: "1/4 MILE · TRUCK PARKING", size: 32 }], "#1f6b3a")
      }
      if (S.kind === "weigh") {
        const sc = S.scale
        patchOn(S, -sc.hu, sc.hu, 5.5 - sc.hv, 5.5 + sc.hv, scaleMat, 0.012)
        for (const u of [-sc.hu, sc.hu]) patchOn(S, u - 0.25, u + 0.25, 5.5 - sc.hv, 5.5 + sc.hv, yellowPaint, 0.025)
        const house = building(6, 4, 3, "SCALE")
        place(S, house, 2, 13, S.side > 0 ? Math.PI : 0)
        { const c = S.at(2, 13); addObstacle({ x: c.x, z: c.z, ux: S.ux, uz: S.uz, hu: 3.3, hv: 2.3 }) }
        // Traffic light past the scale: red until you are weighed, then green.
        const pole = new THREE.Group()
        pole.add(box(0.15, 4, 0.15, steel, 0, 2, 0), box(0.5, 1.2, 0.4, stationMats.pumpDark, 0, 4.4, 0))
        const rl = new THREE.Mesh(new THREE.CircleGeometry(0.16, 12), red), gl = new THREE.Mesh(new THREE.CircleGeometry(0.16, 12), green)
        rl.position.set(0, 4.7, 0.21); gl.position.set(0, 4.15, 0.21); pole.add(rl, gl)
        const lp = place(S, pole, 16, 9, -Math.PI / 2)
        addObstacle({ x: lp.x, z: lp.z, r: 0.3 })
        siteMovers.push({ S, kind: "weigh", red, green })
        approachSigns(S, [{ text: "WEIGH STATION", size: 56 }, { text: "ALL TRUCKS MUST ENTER", size: 34 }], "#1f6b3a")
      }
      if (S.kind === "toll") {
        // Plaza across the highway: a roof on posts beyond the shoulders, a booth on each shoulder
        // and a striped arm over each direction's lanes.
        const p = edgePoint(S.e, S.s), g = new THREE.Group()
        const W = ROAD_HALF + 1.4
        g.add(box(2 * W + 1, 0.6, 9, white, 0, 6.3, 0))
        const fasc = new THREE.Mesh(new THREE.PlaneGeometry(2 * W, 1), new THREE.MeshStandardMaterial({ map: signTexture([{ text: "TOLL PLAZA · TRUCKS $6 PER AXLE", size: 44 }], { bg: "#e8b923", fg: "#1a1d20", w: 1024, h: 64 }), emissive: "#fff", emissiveIntensity: 0 }))
        night.push([fasc.material, 0.3])
        for (const sd of [1, -1]) { const f = fasc.clone(); f.position.set(0, 6.3, sd * 4.52); if (sd < 0) f.rotation.y = Math.PI; g.add(f) }
        const panelP = new THREE.Mesh(new THREE.PlaneGeometry(2 * W - 1, 7).rotateX(Math.PI / 2), stationMats.panel); panelP.position.y = 5.99; g.add(panelP)
        for (const x of [-W, W]) for (const z of [-3.6, 3.6]) g.add(box(0.5, 6, 0.5, white, x, 3, z))
        const arms = []
        for (const sd of [1, -1]) {
          const bx = sd * (EDGE_W + 1.25)
          const booth = new THREE.Group()
          booth.add(box(1.6, 2.6, 3, white, 0, 1.3, 0), box(1.8, 0.2, 3.2, stationMats.pumpDark, 0, 2.7, 0))
          for (const z of [-0.8, 0.8]) { const w = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 1), glass); w.position.set(-sd * 0.81, 1.6, z); w.rotation.y = -sd * Math.PI / 2; booth.add(w) }
          booth.position.set(bx, 0, 0); g.add(booth)
          // Arm over this direction's lanes (traffic keeps right, so it sits on the approach side).
          const pivot = new THREE.Group(); pivot.position.set(sd * (EDGE_W + 0.35), 1.05, -sd * 1.9)
          const arm = new THREE.Mesh(new THREE.BoxGeometry(EDGE_W - 0.2, 0.12, 0.12), armMat); arm.position.x = -sd * (EDGE_W - 0.2) / 2; pivot.add(arm)
          g.add(pivot); arms.push({ pivot, sd, lift: 0 })
        }
        g.position.set(p.x, p.y + 0.3, p.z); g.rotation.y = Math.atan2(p.tx, p.tz)
        scene.add(g)
        // Booth and post obstacles (in world space: x across the road, z along it).
        const ax = -p.tz, az = p.tx   // across the road
        for (const x of [-(EDGE_W + 1.25), EDGE_W + 1.25]) addObstacle({ x: p.x + ax * x, z: p.z + az * x, ux: ax, uz: az, hu: 0.85, hv: 1.6 })
        for (const x of [-W, W]) for (const z of [-3.6, 3.6]) addObstacle({ x: p.x + ax * x + p.tx * z, z: p.z + az * x + p.tz * z, r: 0.35 })
        siteMovers.push({ S, kind: "toll", arms, p })
        approachSigns(S, [{ text: "TOLL PLAZA", size: 60 }, { text: "1/4 MILE · PAY AHEAD", size: 34 }], "#b8862a")
      }
    }
  }
  /** Lift the toll arms for anything close (the player pays as they pass) and light the scale. */
  function updateSites(dt, x, z, others, weighed, minutes) {
    const open = (minutes % 1440) >= 360 && (minutes % 1440) < 1320
    for (const M of siteMovers) {
      if (M.kind === "weigh") { const ok = weighed(M.S.id); M.red.emissiveIntensity = open && !ok ? 3 : 0.2; M.green.emissiveIntensity = open && ok ? 3 : 0.2; continue }
      const near = (px, pz) => Math.hypot(px - M.p.x, pz - M.p.z) < 45
      const lift = near(x, z) || others.some((c) => near(c.x, c.z))
      for (const A of M.arms) { A.lift = clamp(A.lift + (lift ? 1.5 : -0.8) * dt, 0, 1); A.pivot.rotation.z = -A.sd * A.lift * 1.45 }
    }
  }

  // Lamp posts (instanced).
  const posts = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.1, 0.14, 7, 6).translate(0, 3.5, 0), darkMat, lampPos.length)
  const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.25, 1.4).translate(0, 7, -0.6), bulbMat, lampPos.length)
  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3()
  lampPos.forEach(([x, y, z, a], i) => {
    q.setFromAxisAngle(up, -a + Math.PI / 2)
    mtx.compose(v.set(x, y + 0.3, z), q, one)
    posts.setMatrixAt(i, mtx); heads.setMatrixAt(i, mtx)
  })
  posts.castShadow = true
  scene.add(posts, heads)

  // Reflector posts along the highways.
  const refl = []
  EDGES.forEach((E, e) => {
    for (let s = HUB_R + 120; s < E.len - HUB_R - 120; s += 50) {
      const p = edgePoint(e, s)
      for (const side of [-1, 1]) refl.push([p.x - p.tz * side * (ROAD_HALF + 2.2), p.y, p.z + p.tx * side * (ROAD_HALF + 2.2)])
    }
  })
  const reflMat = new THREE.MeshStandardMaterial({ color: "#f1f1ee", roughness: 0.6 })
  const capMat = new THREE.MeshStandardMaterial({ color: "#ff8a1f", emissive: "#ff8a1f", emissiveIntensity: 0 })
  night.push([capMat, 2])
  const rp = new THREE.InstancedMesh(new THREE.BoxGeometry(0.14, 1.1, 0.14).translate(0, 0.55, 0), reflMat, refl.length)
  const rc = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.18, 0.16).translate(0, 0.95, 0), capMat, refl.length)
  refl.forEach(([x, y, z], i) => { mtx.makeTranslation(x, y + 0.2, z); rp.setMatrixAt(i, mtx); rc.setMatrixAt(i, mtx) })
  scene.add(rp, rc)

  // The forest: firs and hemlocks on the slopes, cedars and alders down by the water,
  // the odd dead snag. Kept clear of towns, roads, water, cliffs and the snow line.
  const trees = [], tr = rng(4242)
  for (let tries = 0; tries < 150000; tries++) {
    const x = (tr() - 0.5) * (SIZE - 60), z = (tr() - 0.5) * (SIZE - 60)
    const dens = fbm(x * 0.004 + 50, z * 0.004)
    if (tr() > smooth((dens - 0.33) * 4) * 0.92 + 0.03) continue
    const h = terrainAt(x, z)
    if (h < WATER + 1.2 || h > 172 + fbm(x * 0.02, z * 0.02) * 25) continue
    const slope = Math.hypot(terrainAt(x + 3, z) - terrainAt(x - 3, z), terrainAt(x, z + 3) - terrainAt(x, z - 3)) / 6
    if (slope > 0.85) continue
    if (TOWNS.some((t) => Math.hypot(x - t.x, z - t.z) < 160)) continue
    if (siteAt(x, z, 10)) continue
    const r = nearestRoad(x, z, 40)
    if (r && r.d < ROAD_HALF + 8) continue
    const wet = h < WATER + 9, roadside = r && r.d < ROAD_HALF + 26, pick = tr()
    // Species: 0 fir, 1 hemlock, 2 cedar, 3 alder, 4 snag.
    const sp = wet ? (pick < 0.15 ? 0 : pick < 0.35 ? 1 : pick < 0.68 ? 2 : 3)
      : roadside ? (pick < 0.45 ? 0 : pick < 0.62 ? 1 : pick < 0.78 ? 2 : pick < 0.97 ? 3 : 4)
        : (pick < 0.5 ? 0 : pick < 0.75 ? 1 : pick < 0.92 ? 2 : pick < 0.97 ? 3 : 4)
    const sc = sp === 3 ? 0.7 + tr() * 0.4 : sp === 4 ? 0.7 + tr() * 0.5 : 0.55 + tr() * 0.55
    trees.push([x, h - 0.3, z, sc, tr() * 6.283, sp, tr()])
    addObstacle({ x, z, r: (sp === 3 ? 0.35 : 0.55) * sc })
  }
  const forest = createForest(scene, trees, HALF)

  // Ground cover: grass tufts along the verges and in the open, ferns and salal under the trees,
  // rocks on the slopes, stumps and fallen logs in the woods. Generated per cell as the camera nears.
  const groundCover = createGroundCover(scene, (x0, z0, size) => {
    const out = [], rr = rng(((Math.floor(x0) * 73856093) ^ (Math.floor(z0) * 19349663)) | 0)
    const spot = (tries, fn) => { for (let n = 0; n < tries; n++) fn(x0 + rr() * size, z0 + rr() * size) }
    const site = (x, z) => {
      const h = terrainAt(x, z)
      if (h < WATER + 0.5 || h > 170) return null
      const road = nearestRoad(x, z, 40), d = road ? road.d : 99
      if (d < ROAD_HALF + 2.2) return null
      const town = Math.min(...TOWNS.map((t) => Math.hypot(x - t.x, z - t.z)))
      if (town < HUB_R + 8) return null
      if (blockedAt(x, z, 0.6) || siteAt(x, z, 2)) return null
      const slope = Math.hypot(terrainAt(x + 2, z) - terrainAt(x - 2, z), terrainAt(x, z + 2) - terrainAt(x, z - 2)) / 4
      return { h, d, town, slope, wood: smooth((fbm(x * 0.004 + 50, z * 0.004) - 0.36) * 5) }
    }
    // Tufts and ferns.
    spot(320, (x, z) => {
      const c = site(x, z)
      if (!c || c.slope > 0.9) return
      const verge = c.d < 30 ? 1 - smooth((c.d - 18) / 12) : 0, inTown = c.town < 170
      const pick = rr()
      if (c.wood > 0.45 && !inTown && pick < c.wood * 0.75) {
        const k = rr() < 0.62 ? 0 : 1
        out.push([x, c.h - 0.05, z, 1.0 + rr() * 0.9, rr() * 6.283, k])
      } else if (pick < 0.3 + verge * 0.55 - (inTown ? 0.22 : 0)) {
        out.push([x, c.h - 0.04, z, 1.1 + rr() * 0.9, rr() * 6.283, rr() < 0.55 ? 2 : 3])
      }
    })
    // Rocks: more on steep ground and by the water, few on the verges.
    spot(5, (x, z) => {
      const c = site(x, z)
      if (!c || c.town < 160) return
      const p = 0.12 + smooth((c.slope - 0.25) * 3) * 0.7 + (c.h < WATER + 4 ? 0.3 : 0)
      if (rr() > p) return
      const big = rr(), k = big < 0.65 || c.d < 20 ? 4 : big < 0.92 || c.d < 30 ? 5 : 6
      const sc = 0.7 + rr() * 0.7
      out.push([x, c.h - 0.18 * sc * (k - 3), z, sc, rr() * 6.283, k])
    })
    // Stumps and fallen logs in the woods.
    spot(2, (x, z) => {
      const c = site(x, z)
      if (!c || c.wood < 0.5 || c.d < 22 || c.town < 180 || c.slope > 0.45 || rr() > c.wood * 0.55) return
      const k = rr() < 0.6 ? 7 : 8
      out.push([x, c.h - (k === 8 ? 0.12 : 0.05), z, 0.8 + rr() * 0.4, rr() * 6.283, k])
    })
    return out
  }, { density: opts.software ? 0.3 : 1 })

  // Shade the ground under the trees (needle litter and canopy shadow), so forests read
  // as forests even far beyond the real shadows.
  {
    const occ = new Float32Array(N * N)
    for (const [x, , z, sc, , sp] of trees) {
      const fx = (x + HALF) / STEP, fz = (z + HALF) / STEP, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j
      const w = sc * (sp === 3 ? 0.6 : sp === 4 ? 0.3 : 1)
      occ[j * N + i] += w * (1 - u) * (1 - v); occ[j * N + i + 1] += w * u * (1 - v)
      occ[(j + 1) * N + i] += w * (1 - u) * v; occ[(j + 1) * N + i + 1] += w * u * v
    }
    const litter = new THREE.Color("#3a3a22"), cc = new THREE.Color()
    for (let k = 0; k < N * N; k++) {
      if (!occ[k]) continue
      const f = smooth(occ[k] / 1.6)
      cc.setRGB(col[k * 3], col[k * 3 + 1], col[k * 3 + 2]).lerp(litter, f * 0.35).multiplyScalar(1 - f * 0.4)
      col[k * 3] = cc.r; col[k * 3 + 1] = cc.g; col[k * 3 + 2] = cc.b
      splat[k * 4] = Math.max(splat[k * 4], f)
    }
    terrain.geometry.attributes.color.needsUpdate = true
    terrain.geometry.attributes.splat.needsUpdate = true
  }

  // Depot beacons (blue = pick up a job here, green = deliver here).
  const beaconGeo = new THREE.CylinderGeometry(2.2, 2.2, 60, 24, 1, true).translate(0, 30, 0)
  const beacons = TOWNS.map((t) => {
    const m = new THREE.Mesh(beaconGeo, new THREE.MeshBasicMaterial({ color: "#3da9ff", transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }))
    m.position.set(t.bay.cx, t.y, t.bay.cz)
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(t.bay.hu * 2, t.bay.hv * 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: "#4dff88", transparent: true, opacity: 0.25, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 }))
    fill.position.set(t.bay.cx, t.y + 0.32, t.bay.cz); fill.rotation.y = -t.bay.angle; fill.visible = false
    const fill2 = new THREE.Mesh(fill.geometry, fill.material)
    fill2.position.set(t.bay2.cx, t.y + 0.32, t.bay2.cz); fill2.rotation.y = -t.bay2.angle; fill2.visible = false
    scene.add(m, fill, fill2)
    return { beam: m, fill, fill2 }
  })

  function blockedAt(x, z, rad = 0) {
    const list = ogrid.get(Math.floor((z + HALF) / OC) * OGN + Math.floor((x + HALF) / OC))
    if (!list) return null
    for (const o of list) {
      if (o.r) { if ((x - o.x) ** 2 + (z - o.z) ** 2 < (o.r + rad) ** 2) return o }
      else {
        const dx = x - o.x, dz = z - o.z
        if (Math.abs(dx * o.ux + dz * o.uz) < o.hu + rad && Math.abs(-dx * o.uz + dz * o.ux) < o.hv + rad) return o
      }
    }
    return null
  }

  return {
    terrain, colors: col, beacons, blockedAt, water, forest, groundCover, rails, updateSites,
    setNight(f) { for (const [m, max, min = 0] of night) m.emissiveIntensity = lerp(min, max, f) },
  }
}

/** A fir: trunk plus a stack of short boughs, so it is not one green triangle. */
const TREE = {
  trunk: new THREE.CylinderGeometry(0.18, 0.38, 3.2, 7).translate(0, 1.5, 0),
  crown: mergeGeometries([[3.5, 1.7, 1.5], [3.15, 1.6, 2.5], [2.75, 1.5, 3.5], [2.3, 1.45, 4.45], [1.85, 1.35, 5.35], [1.4, 1.25, 6.2], [0.95, 1.15, 7.0], [0.5, 1.0, 7.7]].map(([r, h, y]) => new THREE.ConeGeometry(r, h, 8).translate(0, y + h / 2 - 0.4, 0))),
}
