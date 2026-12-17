// The truck: plain-data state, driving physics with an articulated trailer, and the 3D models.
import * as THREE from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { groundAt, clamp, lerp, signTexture } from "./world.js"

export const WB = 5.6        // wheelbase: front axle to the middle of the drive axles
export const HITCH = 0.35    // fifth wheel ahead of the drive axles
export const LT = 11.65      // kingpin to the middle of the trailer axles
export const TANK = 400      // litres
const GEAR_TOP = [3.2, 4.6, 6.2, 8, 10.2, 12.6, 15.2, 18, 21, 24, 27, 30.5]
const VMAX = 29.2            // speed limiter, about 105 km/h

export const CARGO = [
  { name: "Lumber", trailer: "flatbed", load: "lumber", rate: 1.0, mass: 0.75 },
  { name: "Steel beams", trailer: "flatbed", load: "steel", rate: 1.25, mass: 1.0 },
  { name: "Christmas trees", trailer: "flatbed", load: "trees", rate: 1.15, mass: 0.4 },
  { name: "Paper rolls", trailer: "box", rate: 1.0, mass: 0.6 },
  { name: "Furniture", trailer: "box", rate: 1.1, mass: 0.4, fragile: true },
  { name: "Fresh salmon", trailer: "reefer", rate: 1.45, mass: 0.5, fragile: true },
  { name: "Apples", trailer: "reefer", rate: 1.2, mass: 0.55 },
  { name: "Milk", trailer: "tanker", rate: 1.3, mass: 0.8 },
  { name: "Diesel", trailer: "tanker", rate: 1.5, mass: 0.9, fragile: true },
]

export function createTruck(x, z, heading) {
  return { x, z, heading, y: 0, pitch: 0, roll: 0, speed: 0, steer: 0, wheel: 0, gear: 1, rpm: 650, shift: 0, throttle: 0, brake: 0,
    fuel: TANK, damage: 0, odo: 0, paved: true, trailer: null, wheelSpin: 0, impact: 0 }
}

export function hitchOf(t) {
  return { x: t.x + Math.sin(t.heading) * HITCH, z: t.z + Math.cos(t.heading) * HITCH }
}
export function attachTrailer(t, cargo) {
  const h = hitchOf(t)
  t.trailer = { cargo, heading: t.heading, x: h.x - Math.sin(t.heading) * LT, z: h.z - Math.cos(t.heading) * LT, y: 0, pitch: 0, roll: 0 }
}

/** Points that must stay clear of buildings: tractor corners and trailer corners. */
export function hullPoints(t) {
  const pts = []
  const fx = Math.sin(t.heading), fz = Math.cos(t.heading)
  for (const [f, s] of [[7.55, 1.25], [7.55, -1.25], [3.95, 1.3], [3.95, -1.3], [-1.3, 1.25], [-1.3, -1.25]]) pts.push([t.x + fx * f + fz * s, t.z + fz * f - fx * s])
  if (t.trailer) {
    const tr = t.trailer, h = hitchOf(t), gx = Math.sin(tr.heading), gz = Math.cos(tr.heading)
    for (const [f, s] of [[0.9, 1.25], [0.9, -1.25], [-7, 1.3], [-7, -1.3], [-15.2, 1.3], [-15.2, -1.3]]) pts.push([h.x + gx * f + gz * s, h.z + gz * f - gx * s])
  }
  return pts
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

/** Advance the truck by dt. input: { throttle 0..1, reverse 0..1, steer -1..1 (left +), handbrake } */
export function stepTruck(t, input, dt, blockedAt) {
  const v = t.speed, av = Math.abs(v)
  const mass = t.trailer ? 1 + t.trailer.cargo.mass : 1

  // Steering like a real wheel: holding a key turns the wheel gradually (about 1.2 s to full lock),
  // releasing lets it unwind. Lock is limited so the turn never asks for more than ~3.2 m/s² of
  // sideways grip, which is what keeps a 40-tonne rig from swerving lane to lane at highway speed.
  t.wheel ??= 0
  const wheelRate = input.steer === 0 ? 1.6 : Math.sign(input.steer) !== Math.sign(t.wheel) && t.wheel !== 0 ? 2.2 : 0.85
  t.wheel += clamp(input.steer - t.wheel, -wheelRate * dt, wheelRate * dt)
  const maxSteer = Math.min(0.62, Math.atan((3.2 * WB) / Math.max(1, v * v)))
  t.steer += clamp(t.wheel * maxSteer - t.steer, -1.2 * dt, 1.2 * dt)

  // Pedals.
  let throttle = 0, brake = 0
  if (input.throttle > 0) { if (v < -0.3) brake = 1; else throttle = input.throttle }
  if (input.reverse > 0) { if (v > 0.3) brake = 1; else throttle = -input.reverse }
  if (t.fuel <= 0) throttle = 0
  if (t.shift > 0) { t.shift -= dt; throttle *= 0.2 }
  t.throttle = throttle; t.brake = brake

  // Forces, as accelerations.
  const front = groundAt(t.x + Math.sin(t.heading) * WB, t.z + Math.cos(t.heading) * WB)
  const rear = groundAt(t.x, t.z)
  t.paved = front.paved || rear.paved
  const slope = (front.y - rear.y) / WB
  let accel = 0
  if (throttle > 0) accel += throttle * 2.3 * Math.pow(Math.max(0, 1 - v / VMAX), 0.55) / mass
  if (throttle < 0 && v > -4.5) accel += throttle * 1.3 / mass
  accel -= 9.81 * slope * 0.55
  let decel = 0.1 + 0.00042 * v * v + (throttle === 0 ? 0.3 : 0)
  if (!t.paved) decel += 0.8 + av * 0.05
  if (front.wet || rear.wet) decel += 3 + av * 0.3
  if (brake) decel += 6.2 / Math.sqrt(mass)
  if (input.handbrake) decel += 7
  let nv = v + accel * dt
  const dv = decel * dt
  if (Math.abs(nv) <= dv && throttle === 0) nv = 0
  else nv -= Math.sign(nv) * Math.min(dv, Math.abs(nv))
  t.speed = nv

  // Kinematic bicycle model for the tractor.
  const prev = { x: t.x, z: t.z, heading: t.heading, tr: t.trailer && { ...t.trailer } }
  t.heading += (nv / WB) * Math.tan(t.steer) * dt
  t.x += Math.sin(t.heading) * nv * dt
  t.z += Math.cos(t.heading) * nv * dt

  // Trailer: its axle slides toward the hitch without slipping sideways.
  if (t.trailer) {
    const tr = t.trailer, h = hitchOf(t)
    let dx = h.x - tr.x, dz = h.z - tr.z
    const d = Math.hypot(dx, dz) || 1
    tr.heading = Math.atan2(dx, dz)
    const art = wrap(t.heading - tr.heading)
    if (Math.abs(art) > 1.4) tr.heading = t.heading - Math.sign(art) * 1.4
    tr.x = h.x - Math.sin(tr.heading) * LT
    tr.z = h.z - Math.cos(tr.heading) * LT
    void d
  }

  // Deep water: wade into the shallows, but stop where it gets deep.
  t.wade = false
  if (av > 0.01) {
    const p = nv >= 0 ? [t.x + Math.sin(t.heading) * (WB + 1.5), t.z + Math.cos(t.heading) * (WB + 1.5)]
      : t.trailer ? [t.trailer.x, t.trailer.z] : [t.x - Math.sin(t.heading) * 1.6, t.z - Math.cos(t.heading) * 1.6]
    if (groundAt(p[0], p[1]).deep) {
      t.x = prev.x; t.z = prev.z; t.heading = prev.heading
      if (prev.tr) Object.assign(t.trailer, prev.tr)
      t.speed = nv = 0; t.wade = true
    }
  }

  // Collisions with buildings, sign posts and trees: undo the move and bounce.
  t.impact = 0
  if (blockedAt && av > 0.01 && !t.wade) {
    for (const [px, pz] of hullPoints(t)) {
      if (blockedAt(px, pz)) {
        t.x = prev.x; t.z = prev.z; t.heading = prev.heading
        if (prev.tr) Object.assign(t.trailer, prev.tr)
        t.impact = av
        if (av > 2) t.damage = Math.min(100, t.damage + av * 0.8)
        t.speed = -nv * 0.15
        break
      }
    }
  }

  // Engine and automatic gearbox (for the gauges and the engine sound).
  if (nv >= -0.05) {
    const rpmFor = (g) => 650 + (Math.abs(nv) / GEAR_TOP[g - 1]) * 1450
    if (rpmFor(t.gear) > 1780 && t.gear < 12) { t.gear++; t.shift = 0.35 }
    else if (t.gear > 1 && rpmFor(t.gear) < 1050) { t.gear--; t.shift = 0.2 }
  } else t.gear = 1
  let targetRpm = 650 + (av / GEAR_TOP[t.gear - 1]) * 1450
  if (Math.abs(throttle) > 0 && av < 1) targetRpm = Math.max(targetRpm, 1000 + Math.abs(throttle) * 300)
  if (t.shift > 0) targetRpm *= 0.85
  t.rpm = lerp(t.rpm, clamp(targetRpm, 600, 2100), 1 - Math.exp(-dt * 6))

  // Fuel and odometer.
  t.fuel = Math.max(0, t.fuel - 0.027 * (0.3 + Math.max(0, throttle)) * (0.7 + 0.3 * mass) * av * dt)
  t.odo += av * dt

  // Ride height, pitch and roll from the ground under the wheels.
  const k = 1 - Math.exp(-dt * 10)
  const fy = groundAt(t.x + Math.sin(t.heading) * WB, t.z + Math.cos(t.heading) * WB).y
  const ry = groundAt(t.x, t.z).y
  const lx = Math.cos(t.heading), lz = -Math.sin(t.heading)
  const ly = groundAt(t.x + lx * 1.1 + Math.sin(t.heading) * 2.8, t.z + lz * 1.1 + Math.cos(t.heading) * 2.8).y
  const ryy = groundAt(t.x - lx * 1.1 + Math.sin(t.heading) * 2.8, t.z - lz * 1.1 + Math.cos(t.heading) * 2.8).y
  t.y = lerp(t.y, ry, k)
  t.pitch = lerp(t.pitch, Math.atan2(fy - ry, WB), k)
  t.roll = lerp(t.roll, clamp(Math.atan2(ly - ryy, 2.2) + clamp(nv * Math.tan(t.steer) * 0.004, -0.04, 0.04), -0.2, 0.2), k)
  if (t.trailer) {
    const tr = t.trailer, h = hitchOf(t)
    const hy = t.y + Math.sin(t.pitch) * HITCH, ay = groundAt(tr.x, tr.z).y
    tr.y = hy
    tr.pitch = lerp(tr.pitch, Math.atan2(hy - ay, LT), k)
    void h
  }
  t.wheelSpin += (nv / 0.52) * dt
}

// --- Models -------------------------------------------------------------------------

const std = (color, rough = 0.6, metal = 0) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal })
const MAT = {
  chrome: std("#d9dde0", 0.18, 1),
  dark: std("#1d1f22", 0.7),
  rubber: std("#151515", 0.9),
  rim: std("#b9bec2", 0.3, 0.8),
  glass: new THREE.MeshStandardMaterial({ color: "#0d1418", roughness: 0.05, metalness: 0.5, transparent: true, opacity: 0.3 }),
  interior: std("#3a3936", 0.85),
  seat: std("#5a4a3c", 0.9),
  head: new THREE.MeshStandardMaterial({ color: "#fffbe8", emissive: "#fff6d8", emissiveIntensity: 0.2 }),
  tail: new THREE.MeshStandardMaterial({ color: "#8a0d0d", emissive: "#ff2a1a", emissiveIntensity: 0.3 }),
  amber: new THREE.MeshStandardMaterial({ color: "#c77a0f", emissive: "#ffa020", emissiveIntensity: 0.3 }),
}
export const LIGHT_MATS = MAT

function box(parent, w, h, d, mat, x, y, z) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true
  parent.add(m)
  return m
}
function cyl(parent, r, len, mat, x, y, z, axis = "y", seg = 16) {
  const g = new THREE.CylinderGeometry(r, r, len, seg)
  if (axis === "x") g.rotateZ(Math.PI / 2)
  if (axis === "z") g.rotateX(Math.PI / 2)
  const m = new THREE.Mesh(g, mat)
  m.position.set(x, y, z); m.castShadow = true
  parent.add(m)
  return m
}
const wheelGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.32, 20).rotateZ(Math.PI / 2)
const rimGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.34, 12).rotateZ(Math.PI / 2)
function wheel(parent, x, z, spinners) {
  const pivot = new THREE.Group(); pivot.position.set(x, 0.52, z)
  const spin = new THREE.Group()
  const tyre = new THREE.Mesh(wheelGeo, MAT.rubber); tyre.castShadow = true
  const rim = new THREE.Mesh(rimGeo, MAT.rim)
  // A spoke so you can see the wheels turn.
  const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.5, 0.08), MAT.dark)
  spin.add(tyre, rim, spoke)
  pivot.add(spin); parent.add(pivot)
  spinners.push(spin)
  return pivot
}

/** Tractor model. Origin: ground under the middle of the drive axles; +z forward.
 *  The body is the Blender file models/tractor.glb (cabin, hood, engine, transmission, wheels). */
export function createTruckView(color = "#8e1b1b") {
  const g = new THREE.Group()
  const spinners = [], steer = [], cabGlass = []
  void color

  // Cab interior, only shown in the cab camera. Fitted to Neon's cab: side glass at x ±1.21,
  // windshield from z 4.56 (bottom, y 2.1) leaning back to z 4.17 (top, y 3.02), doors from z 3.12.
  const inside = new THREE.Group()
  box(inside, 2.36, 0.5, 0.5, MAT.interior, 0, 1.86, 4.42)                      // dash, top just under the glass
  for (const s of [-1, 1]) {
    box(inside, 0.05, 0.62, 1.5, MAT.interior, s * 1.18, 1.72, 3.75)           // door panels below the windows
    box(inside, 0.07, 0.96, 0.07, MAT.dark, s * 1.14, 2.56, 4.37).rotation.x = -0.4  // A-pillars along the glass
  }
  box(inside, 0.04, 0.96, 0.04, MAT.dark, 0, 2.56, 4.38).rotation.x = -0.4     // centre post of the split windshield
  box(inside, 2.4, 0.05, 1.3, MAT.interior, 0, 3.07, 3.5)                       // headliner
  box(inside, 2.4, 1.9, 0.05, MAT.interior, 0, 2.1, 2.9)                        // bulkhead to the sleeper
  box(inside, 0.6, 0.15, 0.6, MAT.seat, 0.55, 1.68, 3.45)
  const wheelGrp = new THREE.Group()
  wheelGrp.add(new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.028, 8, 28), MAT.dark))
  const spokeBar = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.02), MAT.dark)
  wheelGrp.add(spokeBar)
  wheelGrp.position.set(0.55, 2.22, 4.02); wheelGrp.rotation.x = -0.45
  const wheelSpin = new THREE.Group(); wheelGrp.add(wheelSpin); wheelSpin.add(spokeBar)
  inside.add(wheelGrp)
  // Gauge faces.
  const gauge = new THREE.Mesh(new THREE.PlaneGeometry(0.7, 0.22), new THREE.MeshBasicMaterial({ map: signTexture([{ text: "◐  ◑  ◒", size: 90 }], { bg: "#111", fg: "#ffcf6a", w: 256, h: 96 }) }))
  gauge.position.set(0.55, 2.12, 4.17); gauge.rotation.set(-0.5, Math.PI, 0)
  inside.add(gauge)
  inside.visible = false
  g.add(inside)

  // The player's lamps are their own materials, so brake lights don't light up the traffic.
  const headMat = MAT.head.clone(), tailMat = MAT.tail.clone()
  // Real finishes instead of the model's flat ones: deep metallic paint under a clear coat
  // (no painted-on panel lines, which made the cab look like planks), mirror chrome,
  // polished aluminium wheels, tinted glass and matte tyres.
  const finish = {
    paint: new THREE.MeshPhysicalMaterial({ name: "paint", color: "#6a080e", metalness: 0.22, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.04 }),
    chrome: new THREE.MeshPhysicalMaterial({ name: "chrome", color: "#eef1f4", metalness: 1, roughness: 0.07 }),
    rim: new THREE.MeshPhysicalMaterial({ name: "rim", color: "#dfe3e6", metalness: 1, roughness: 0.17, clearcoat: 0.6, clearcoatRoughness: 0.1 }),
    glass: new THREE.MeshPhysicalMaterial({ name: "glass", color: "#0d171c", metalness: 0, roughness: 0.03, transparent: true, opacity: 0.58, side: THREE.DoubleSide }),
    dark: new THREE.MeshPhysicalMaterial({ name: "dark", color: "#141619", metalness: 0.25, roughness: 0.5, clearcoat: 0.3, clearcoatRoughness: 0.35 }),
  }
  const shiny = Object.values(finish)
  const ready = new GLTFLoader().loadAsync(new URL("../models/tractor.glb", import.meta.url).href).then((gltf) => {
    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true
        o.receiveShadow = true
        // Material names from the Blender file, old (paint, rim, dark) or role-named (Paint, Aluminium, Plastic).
        const role = { aluminium: "rim", plastic: "dark" }[o.material.name.toLowerCase()] || o.material.name.toLowerCase()
        const own = finish[role]
        if (own) o.material = own
        else if (role === "rubber") Object.assign(o.material, { roughness: 0.93, metalness: 0 })
        if (o.name.startsWith("Head")) o.material = headMat
        if (o.name.startsWith("Tail")) o.material = tailMat
      }
      // The cab camera sits behind this glass; its sky reflection would wash out the whole view.
      if (/^(Windshield|DoorGlass)/.test(o.name)) cabGlass.push(o)
      if (o.name.startsWith("Spin")) spinners.push(o)
      if (o.name === "SteerL" || o.name === "SteerR") steer.push(o)
    })
    g.add(gltf.scene)
  })

  // Two dipped heads, plus a wide dim fill so the road in front of the bumper is visible.
  const beams = [-1.02, 1.02].map((x) => {
    const beam = new THREE.SpotLight("#fff1d4", 0, 78, 0.46, 0.42, 1.15)
    beam.position.set(x, 1.22, 6.95)                // just ahead of the model's HeadL/HeadR lamps
    beam.target.position.set(x * 0.25, -2.5, 46)
    g.add(beam, beam.target)
    return beam
  })
  const fill = new THREE.SpotLight("#e7eef8", 0, 28, 1.15, 0.85, 1.5)
  fill.position.set(0, 1.5, 7.0)
  fill.target.position.set(0, -0.4, 16)
  g.add(fill, fill.target)

  /** The truck's finishes reflect the current sky a little more strongly than the landscape does. */
  const setEnv = (env) => {
    for (const m of shiny) {
      m.envMap = env; m.envMapIntensity = 1.0
      if (!m.userData.env) { m.needsUpdate = true; m.userData.env = true }
    }
  }
  return { group: g, spinners, steer, cabGlass, inside, wheelSpin, beams, fill, headMat, tailMat, ready, setEnv }
}

function trailerSide(cargo) {
  const brands = { box: ["NORTHWOOD FREIGHT", "#1d4f7c"], reefer: ["EVERGREEN FRESH", "#2f7a3e"] }
  const [name, col] = brands[cargo.trailer] || ["CASCADE HAUL", "#8e1b1b"]
  return new THREE.MeshStandardMaterial({ roughness: 0.55, map: (() => {
    const c = document.createElement("canvas"); c.width = 1024; c.height = 192
    const g = c.getContext("2d")
    g.fillStyle = "#f3f2ee"; g.fillRect(0, 0, 1024, 192)
    for (let x = 0; x < 1024; x += 32) { g.fillStyle = "rgba(0,0,0,0.05)"; g.fillRect(x, 0, 3, 192) }
    g.fillStyle = col; g.fillRect(0, 150, 1024, 22)
    g.font = "bold 74px 'Helvetica Neue', Arial"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(name, 512, 82)
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
    return t
  })() })
}

/** Trailer model. Origin: ground under the kingpin; the trailer extends toward -z. */
export function createTrailerView(cargo) {
  const g = new THREE.Group(), spinners = []
  const white = std("#ecebe6", 0.5)
  const len = 16.1, zc = 0.9 - len / 2
  if (cargo.trailer === "box" || cargo.trailer === "reefer") {
    const side = trailerSide(cargo)
    const mats = [side, side, white, std("#2a2b2d"), white, std("#d8d6cf", 0.6)]
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.6, 2.9, len), mats)
    body.position.set(0, 2.8, zc); body.castShadow = body.receiveShadow = true
    g.add(body)
    if (cargo.trailer === "reefer") box(g, 1.9, 1.6, 0.5, std("#9ca3a8", 0.5, 0.3), 0, 3.2, 1.15)
  } else if (cargo.trailer === "flatbed") {
    box(g, 2.6, 0.28, len, std("#3b3a37", 0.8), 0, 1.45, zc)
    const load = cargo.load
    for (let i = 0; i < 4; i++) {
      const z = 0.2 - 2 - i * 3.9
      if (load === "lumber") { box(g, 2.35, 1.1, 3.5, std("#c49a63", 0.9), 0, 2.15, z); box(g, 2.4, 1.12, 0.08, std("#d4b21f"), 0, 2.15, z) }
      if (load === "steel") for (let k = -1; k <= 1; k++) box(g, 0.6, 0.7, 3.6, std("#7c8187", 0.45, 0.7), k * 0.75, 1.95, z)
      if (load === "trees") for (let k = -1; k <= 1; k++) for (const lvl of [0, 1]) {
        const cone = new THREE.Mesh(new THREE.ConeGeometry(0.55, 3.6, 7).rotateX(-Math.PI / 2), std("#2e5b31", 0.9))
        cone.position.set(k * 0.78 + lvl * 0.35, 2.1 + lvl * 0.75, z); cone.castShadow = true; g.add(cone)
      }
    }
  } else {
    box(g, 1.2, 0.3, len - 1, MAT.dark, 0, 1.3, zc)
    const tank = new THREE.Mesh(new THREE.CapsuleGeometry(1.15, len - 3.2, 6, 24).rotateX(Math.PI / 2), std(cargo.name === "Milk" ? "#e9ecee" : "#c9ced3", 0.22, 0.9))
    tank.position.set(0, 2.65, zc); tank.castShadow = true
    g.add(tank)
  }
  box(g, 1.2, 0.25, len, MAT.dark, 0, 1.2, zc)
  for (const s of [-1, 1]) {
    box(g, 0.12, 1.1, 0.12, MAT.dark, s * 0.8, 0.7, -1.8)
    box(g, 0.25, 0.14, 0.05, MAT.tail, s * 1.08, 1.35, 0.9 - len - 0.03)
  }
  box(g, 2.4, 0.14, 0.14, MAT.dark, 0, 0.72, 0.9 - len + 0.3)
  for (const z of [-11.0, -12.3]) for (const x of [-1.27, -0.93, 0.93, 1.27]) wheel(g, x, z, spinners)
  return { group: g, spinners }
}

/** Free a trailer model's own geometries, materials and textures (shared wheel parts and light materials stay). */
const SHARED_GEO = new Set([wheelGeo, rimGeo]), SHARED_MAT = new Set(Object.values(MAT))
export function disposeTrailerView(v) {
  v.group.traverse((o) => {
    if (!o.isMesh) return
    if (!SHARED_GEO.has(o.geometry)) o.geometry.dispose()
    for (const m of [].concat(o.material)) if (!SHARED_MAT.has(m)) { if (m.map) m.map.dispose(); m.dispose() }
  })
}

export function syncTruckView(view, t, trailerView) {
  const g = view.group
  g.position.set(t.x, t.y, t.z)
  g.rotation.set(-t.pitch, t.heading, t.roll, "YXZ")
  for (const s of view.spinners) s.rotation.x = t.wheelSpin
  for (const p of view.steer) p.rotation.y = t.steer
  view.wheelSpin.rotation.z = -t.steer * 6
  if (trailerView && t.trailer) {
    const tr = t.trailer, h = hitchOf(t)
    trailerView.group.position.set(h.x, tr.y, h.z)
    trailerView.group.rotation.set(-tr.pitch, tr.heading, 0, "YXZ")
    for (const s of trailerView.spinners) s.rotation.x = t.wheelSpin
  }
}
