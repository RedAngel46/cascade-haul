// Traffic: cars drive their lane between towns and go round each town square counter-clockwise.
import * as THREE from "three"
import { EDGES, TOWNS, HUB_R, edgePoint, rng, lerp, clamp, smooth } from "./world.js"
import { LIGHT_MATS } from "./truck.js"
import { LANE_W } from "./roads.js"

// Each car keeps to one of the two lanes its way: most in the right lane, faster ones on the left.
const LANE = 1.9
const COLORS = ["#c9ccd1", "#2d4f7c", "#7d1f1f", "#1f1f22", "#e8e6e0", "#456b4a", "#b5882f", "#5b6770", "#8a4b2a"]

function carView(color, kind) {
  const g = new THREE.Group()
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.4 })
  const glass = new THREE.MeshStandardMaterial({ color: "#151c22", roughness: 0.1, metalness: 0.4 })
  const add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; g.add(m); return m }
  const long = kind === "pickup" ? 5.2 : kind === "van" ? 4.9 : 4.4
  add(new THREE.BoxGeometry(1.85, 0.7, long), paint, 0, 0.62, 0)
  if (kind === "van") add(new THREE.BoxGeometry(1.8, 1.1, long - 0.9), paint, 0, 1.45, -0.35)
  else add(new THREE.BoxGeometry(1.6, 0.62, kind === "pickup" ? 1.8 : 2.2), glass, 0, 1.25, kind === "pickup" ? 0.5 : -0.2)
  const wg = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 12).rotateZ(Math.PI / 2)
  const rub = new THREE.MeshStandardMaterial({ color: "#141414", roughness: 0.9 })
  for (const x of [-0.85, 0.85]) for (const z of [long / 2 - 0.85, -long / 2 + 0.85]) add(wg, rub, x, 0.34, z)
  for (const x of [-0.6, 0.6]) {
    add(new THREE.BoxGeometry(0.4, 0.14, 0.05), LIGHT_MATS.head, x, 0.75, long / 2 + 0.01)
    add(new THREE.BoxGeometry(0.4, 0.14, 0.05), LIGHT_MATS.tail, x, 0.78, -long / 2 - 0.01)
  }
  return { group: g, long }
}

export function createTraffic(scene, count = 18) {
  const r = rng(99)
  const cars = []
  for (let i = 0; i < count; i++) {
    const e = Math.floor(r() * EDGES.length), E = EDGES[e]
    const kind = r() < 0.2 ? "pickup" : r() < 0.15 ? "van" : "car"
    const view = carView(COLORS[Math.floor(r() * COLORS.length)], kind)
    scene.add(view.group)
    cars.push({ e, dir: r() < 0.5 ? 1 : -1, s: HUB_R + 60 + r() * (E.len - 2 * HUB_R - 120), v: 15, vmax: 17 + r() * 6, ln: 0, hub: null, hold: 0, x: 0, z: 0, y: 0, heading: 0, view, half: view.long / 2 })
  }

  function enterHub(c) {
    const E = EDGES[c.e], ti = c.dir > 0 ? E.b : E.a, t = TOWNS[ti]
    const options = t.roads.filter((rd) => rd.e !== c.e)
    const next = options.length ? options[Math.floor(r() * options.length)] : t.roads[0]
    const dir = next.atStart ? 1 : -1, s = next.atStart ? HUB_R - 2 : EDGES[next.e].len - HUB_R + 2
    const p = edgePoint(next.e, s)
    const hd = Math.min(s, EDGES[next.e].len - s), lane = LANE + c.ln + 0.5 * (1 - smooth((hd - 31) / 33))
    const ex = p.x - p.tz * dir * lane, ez = p.z + p.tx * dir * lane
    const a0 = Math.atan2(c.z - t.z, c.x - t.x), a1 = Math.atan2(ez - t.z, ex - t.x)
    let span = a0 - a1
    while (span <= 0.3) span += Math.PI * 2
    const pts = [], r0 = Math.hypot(c.x - t.x, c.z - t.z), r1 = Math.hypot(ex - t.x, ez - t.z)
    for (let k = 0; k <= 24; k++) {
      const f = k / 24, a = a0 - span * f
      const rad = f < 0.25 ? lerp(r0, 25, f * 4) : f > 0.75 ? lerp(25, r1, (f - 0.75) * 4) : 25
      pts.push({ x: t.x + Math.cos(a) * rad, z: t.z + Math.sin(a) * rad })
    }
    c.hub = { t, pts, k: 0, next: { e: next.e, dir, s } }
  }

  function place(c) {
    if (c.hub) return
    const p = edgePoint(c.e, c.s)
    // Lanes part a little around the painted island before each roundabout.
    const hd = Math.min(c.s, EDGES[c.e].len - c.s), lane = LANE + c.ln + 0.5 * (1 - smooth((hd - 31) / 33))
    c.x = p.x - p.tz * c.dir * lane; c.z = p.z + p.tx * c.dir * lane; c.y = p.y + 0.3
    c.heading = Math.atan2(p.tx * c.dir, p.tz * c.dir)
  }
  // Slow cars keep right; quicker ones take the left lane.
  cars.forEach((c) => { c.ln = c.vmax < 20.5 ? LANE_W : r() < 0.5 ? 0 : LANE_W })
  cars.forEach(place)

  /** Is anything (other cars, the truck hull) in this car's lane just ahead? */
  function clearAhead(c, hull) {
    const fx = Math.sin(c.heading), fz = Math.cos(c.heading)
    let gap = 40
    const test = (x, z, rad) => {
      const dx = x - c.x, dz = z - c.z, ahead = dx * fx + dz * fz, side = Math.abs(dx * fz - dz * fx)
      if (ahead > 0 && ahead < gap && side < 1.6 + rad) gap = ahead
    }
    for (const o of cars) if (o !== c) test(o.x, o.z, 0.9)
    for (const [x, z] of hull) test(x, z, 0.4)
    return gap - c.half - 2
  }

  function update(dt, truck, hull) {
    const hits = []
    for (const c of cars) {
      if (c.hold > 0) { c.hold -= dt; c.v = 0; continue }
      const room = clearAhead(c, hull)
      const target = room < 2 ? 0 : Math.min(c.hub ? 9 : c.vmax, room * 0.9)
      c.v += clamp(target - c.v, -9 * dt, 2.5 * dt)
      if (c.hub) {
        const h = c.hub, p = h.pts[h.k + 1]
        if (!p) { c.e = h.next.e; c.dir = h.next.dir; c.s = h.next.s; c.hub = null; place(c); continue }
        const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz)
        const step = c.v * dt
        if (d <= step) h.k++
        else { c.x += (dx / d) * step; c.z += (dz / d) * step; c.heading = Math.atan2(dx, dz) }
        c.y = h.t.y + 0.32
      } else {
        c.s += c.v * dt * c.dir
        const E = EDGES[c.e]
        if ((c.dir > 0 && c.s > E.len - HUB_R + 2) || (c.dir < 0 && c.s < HUB_R - 2)) { place(c); enterHub(c) }
        else place(c)
      }
      // Bumps with the truck.
      // Bumps with the truck: a hull point inside the car's own footprint (its box, not a circle,
      // so passing an oncoming car in your own lane never counts as a crash).
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading)
      for (const [x, z] of hull) {
        const dx = x - c.x, dz = z - c.z
        if (Math.abs(dx * fx + dz * fz) < c.half + 0.15 && Math.abs(dx * fz - dz * fx) < 1.05) { hits.push(c); c.hold = 2.5; break }
      }
    }
    for (const c of cars) {
      c.view.group.position.set(c.x, c.y, c.z)
      c.view.group.rotation.y = c.heading
    }
    void truck
    return hits
  }

  return { cars, update }
}
