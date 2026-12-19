// The truck: plain-data state, driving physics with an articulated trailer, and the 3D models.
import * as THREE from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { groundAt, clamp, lerp, signTexture } from "./world.js"
import { createTruckMaterials, patchMaterial, interiorRole, withAO } from "./truck-materials.js"

export const WB = 6.2        // default wheelbase: front axle to the middle of the drive axles
export const HITCH = 0.35    // fifth wheel ahead of the drive axles
export const LT = 11.65      // kingpin to the middle of the trailer axles
export const TANK = 400      // litres
const GEAR_TOP = [3.2, 4.6, 6.2, 8, 10.2, 12.6, 15.2, 18, 21, 24, 27, 30.5]
/** Workshop upgrades (js/shop.js tuneEffects); stock values when none are fitted. */
const NO_TUNE = { power: 1, top: 1, fuel: 1, shift: 0.22 }
const VMAX = 31.3            // speed limiter, about 113 km/h (70 mph)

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

// The trucks you can choose from. Each is a free CC-BY model (makers in ASSETS.md) with its badges taken off;
// sizes are in metres after `scale`, measured from the ground under the middle of the drive axles.
export const TRUCKS = [
  { id: "aero", name: "Aero Sleeper", blurb: "Modern aerodynamic sleeper · 6.2 m wheelbase", url: "models/source/vnl-2025/aero-sleeper.glb",
    scale: 1, wb: 6.2, wheelR: 0.553, front: 7.65, half: 1.25, beam: [0.95, 1.15, 7.55], eye: [0.55, 2.68, 4.85], paint: "#c4c9cf",
    roles: { sleeper: "paint", metalic_purpura: "accent", morado_ss: "accent", aluminio: "rim", glass122: "glass", llantas: "rubber", plast_drk_01: "dark" }, head: ["Material.002"],
    ownCluster: true, materials: { paint: { color: "#c4c9cf" } } },
  { id: "longhood", name: "Long-Hood Sleeper", blurb: "Classic long hood, chrome grille · 5.1 m wheelbase", url: "models/source/peterbilt-579/truck.glb",
    scale: 1.08, wb: 5.13, wheelR: 0.524, front: 6.22, half: 1.3, beam: [0.95, 0.78, 6.3], eye: [0.45, 2.38, 3.83], paint: "#9c1016",
    roles: { body: "paint", chrome: "chrome", silver: "rim", glass: "glass", d_glass: "glass", o_glass: "glass", black_m: "dark" }, head: [],
    materials: {} },
  { id: "longnose", name: "Classic Long-Nose", blurb: "1970s long nose, twin chrome stacks · 5.2 m wheelbase", url: "models/source/kenworth-w900-1974/w900.glb",
    scale: 1, wb: 5.22, wheelR: 0.53, front: 5.99, half: 1.3, beam: [0.87, 0.89, 5.95], eye: [0.42, 2.32, 3.2], paint: "#f1f1ee",
    roles: {}, head: ["lamp"], materials: {} },
]
export const PAINTS = ["#c4c9cf", "#9c1016", "#14315e", "#1d4a2c", "#101214", "#f1f1ee", "#c98a12", "#5a2a9a"]
export const truckSpec = (id) => TRUCKS.find((t) => t.id === id) || TRUCKS[0]

export function createTruck(x, z, heading, spec = TRUCKS[0]) {
  return { x, z, heading, wb: spec.wb, wheelR: spec.wheelR, front: spec.front, half: spec.half, y: 0, pitch: 0, roll: 0, speed: 0, steer: 0, wheel: 0, gear: 1, rpm: 650, shift: 0, throttle: 0, brake: 0,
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
  const F = t.front || 7.65, H = t.half || 1.25
  for (const [f, s] of [[F, H - 0.05], [F, 0.05 - H], [F - 3, H], [F - 3, -H], [-1.6, H], [-1.6, -H]]) pts.push([t.x + fx * f + fz * s, t.z + fz * f - fx * s])
  if (t.trailer) {
    const tr = t.trailer, h = hitchOf(t), gx = Math.sin(tr.heading), gz = Math.cos(tr.heading)
    for (const [f, s] of [[0.9, 1.25], [0.9, -1.25], [-7, 1.3], [-7, -1.3], [-15.2, 1.3], [-15.2, -1.3]]) pts.push([h.x + gx * f + gz * s, h.z + gz * f - gx * s])
  }
  return pts
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

// --- Vehicle dynamics --------------------------------------------------------------------------
// Planar dynamic bicycle model of the tractor (body frame: x forward, y left, yaw r + to the left).
// The truck's position is the middle of the drive axles; the centre of mass sits b metres ahead of
// it and a = L - b behind the steer axle. Each axle's lateral force comes from its slip angle
//   α_f = atan2(v_y + a·r, v_x) - δ,   α_r = atan2(v_y - b·r, v_x)
// through a simplified Pacejka curve  F_y = -μ_eff·F_z·sin(C·atan(B·α)),  B = C_α / (C·μ·F_z),
// with axle loads from the static split plus longitudinal transfer (∓ m·a_x·h/L) and a lateral
// transfer (m·a_y·h/track) that, through tyre load sensitivity, lowers each axle's grip ceiling.
//   m·(v̇_y + v_x·r) = F_yf·cos δ + F_yr,    I_z·ṙ = a·F_yf·cos δ - b·F_yr
// Integrated with semi-implicit Euler in fixed substeps. Below BLEND_LO m/s the slip angles are
// meaningless, so it blends into the kinematic model (no rear slip), which keeps yard work exact.
export const VEHICLE_DYNAMICS_CONFIG = {
  tractorMass: 9000,        // kg, tractor alone
  cgAhead: 0.33,            // centre of mass ahead of the drive axles, as a share of the wheelbase
  cgHeight: 1.25,           // m
  track: 2.05,              // m, wheel track
  yawInertia: 1.15,         // I_z = yawInertia · m · a · b
  trailerEmpty: 7000,       // kg
  trailerCargo: 18000,      // kg of cargo at cargo.mass = 1
  kingpinShare: 0.42,       // share of the trailer's weight on the fifth wheel
  corneringFront: 8.0,      // C_α per newton of axle load (1/rad), steer axle
  corneringRear: 15.0,      // C_α per newton of axle load (1/rad), drive tandem: 8 tyres at a low load each, so stiffer per newton
  mu: 0.85, muGravel: 0.6, muWet: 0.5,
  pacejkaC: 1.35,           // shape: how soon the curve rounds off past its peak
  loadSensitivity: 0.12,    // grip lost per unit of side load above the static side load (steer axle)
  loadSensitivityRear: 0.04,// the same for the drive tandem: eight tyres share the load, so it hardly fades
  maxSteer: 0.55,           // rad, road wheel at full lock
  steerSpeed: 16,           // m/s: lock = maxSteer / (1 + (v / steerSpeed)²), keyboard only
  wheelRate: 1.1, wheelReturn: 1.7, // steering wheel turn and return rates (full lock per second)
  blendLo: 2, blendHi: 5,   // m/s: kinematic below, dynamic above
  substep: 1 / 240, maxSubsteps: 16,
}

// --- Suspension ---------------------------------------------------------------------------------
// Sprung body with three degrees of freedom (heave z, pitch θ nose-up +, roll φ left-up +) on four
// spring-damper corners: steer axle L/R and drive tandem L/R (both tandem axles act as one per side;
// solid axles, so the wheels follow the road). Corner i sits ℓ_i ahead of the centre of mass and y_i
// to the left. Travel (compression +, relative to ride height, levelled like air suspension):
//   c_i = g_i - (z + ℓ_i·θ + y_i·φ),  clamped to [-droop, maxCompression] for the wheel position
//   F_i = max(0, F0_i + k·c_i + c_bump|rebound·ċ_i ± k_arb·(c_L - c_R) + bump stop)
//   m_s·z̈ = ΣF_i - m_s·g
//   I_x·φ̈ = Σ y_i·F_i + m_s·a_y·(h_cg - h_rc)          (lean away from the turn)
//   I_y·θ̈ = Σ ℓ_i·F_i + m_s·a_x·(h_cg - h_pc)          (squat under throttle, dive under braking)
// Tyre load per side: F_z = F_i + unsprung weight + the share of a_y carried by the links
// (m_s·a_y·h_rc / track); that F_z feeds the tyre curves directly.
export const SUSPENSION_CONFIG = {
  restLength: 0.28,          // m, spring length at ride height (for the wheel travel readout)
  maxCompression: 0.12,      // m of bump travel before the bump stop
  maxDroop: 0.1,             // m of rebound travel before the wheel hangs
  stiffness: { front: 230e3, rear: 420e3 },        // N/m per side (rear: both tandem axles)
  bumpDamping: { front: 14e3, rear: 22e3 },        // N·s/m while compressing
  reboundDamping: { front: 24e3, rear: 38e3 },     // N·s/m while extending
  antiRollStiffness: { front: 60e3, rear: 200e3 }, // N per m of left-right travel difference
  springHalf: { front: 0.55, rear: 0.6 },          // m, spring spacing from the centre line
  bumpStop: 2e6,             // N/m past full compression
  unsprung: { front: 800, rear: 2400 },            // kg, axles and wheels
  cgHeight: 1.25,            // m, centre of mass (also used by the tyre model)
  rollCentre: 0.75,          // m, height of the roll centre
  pitchCentre: 0.6,          // m, height of the pitch centre
  rollRadius: 0.95,          // m, I_x = m_s·rollRadius²
  pitchRadius: 2.3,          // m, I_y = m_s·pitchRadius²
  trailerRoll: { stiffness: 3e6, damping: 3e5, radius: 1.1, rollCentre: 0.9 }, // N·m/rad, N·m·s/rad
  cabBounce: { freq: 1.6, damping: 0.35, roll: 0.004, pitch: 0.004, heave: 0.004 }, // seat in the cab view (per m/s²)
}

function suspInit(t, G) {
  const s = t.susp = { z: 0, vz: 0, th: 0, vth: 0, ph: 0, vph: 0, c: [0, 0, 0, 0], cv: [0, 0, 0, 0], F: [0, 0, 0, 0], Fz: [0, 0, 0, 0], g: G.slice(), gv: [0, 0, 0, 0],
    seat: { r: 0, vr: 0, p: 0, vp: 0, y: 0, vy: 0 } }
  // Rest on the road: a plane through the corner heights.
  return suspRest(t, s, G)
}
function suspRest(t, s, G) {
  const P = suspGeom(t)
  const yf = P[0].y, lf = P[0].l, lr = P[2].l
  s.ph = ((G[0] - G[1]) / (2 * yf) + (G[2] - G[3]) / (2 * P[2].y)) / 2
  s.th = ((G[0] + G[1]) / 2 - (G[2] + G[3]) / 2) / (lf - lr)
  s.z = (G[0] + G[1]) / 2 - lf * s.th
  s.vz = s.vth = s.vph = 0
  s.g = G.slice(); s.gv = [0, 0, 0, 0]
  return s
}
/** Corners FL, FR, RL, RR: ℓ (ahead of the centre of mass), y (left), axle key. */
function suspGeom(t) {
  const S = SUSPENSION_CONFIG, A = axleLoads(t, VEHICLE_DYNAMICS_CONFIG, 0, 0)
  return [
    { l: A.a, y: S.springHalf.front, ax: "front" }, { l: A.a, y: -S.springHalf.front, ax: "front" },
    { l: -A.b, y: S.springHalf.rear, ax: "rear" }, { l: -A.b, y: -S.springHalf.rear, ax: "rear" },
  ]
}
/** One substep of the sprung body. G: road height under each corner now; aX, aY body accelerations. */
function suspStep(t, A, G, aX, aY, h) {
  const S = SUSPENSION_CONFIG, s = t.susp, g = 9.81
  const ms = A.m - S.unsprung.front - S.unsprung.rear
  const geom = [{ l: A.a, y: S.springHalf.front, ax: "front" }, { l: A.a, y: -S.springHalf.front, ax: "front" },
    { l: -A.b, y: S.springHalf.rear, ax: "rear" }, { l: -A.b, y: -S.springHalf.rear, ax: "rear" }]
  // Static (levelled) spring loads: the sprung weight split by the centre-of-mass position.
  const F0f = (ms * g * A.b / A.L) / 2, F0r = (ms * g * A.a / A.L) / 2
  let Fsum = 0, Mx = 0, My = 0
  for (let i = 0; i < 4; i++) {
    const P = geom[i], k = S.stiffness[P.ax]
    const c = G[i] - (s.z + P.l * s.th + P.y * s.ph)
    const cv = s.gv[i] - (s.vz + P.l * s.vth + P.y * s.vph)
    s.c[i] = c; s.cv[i] = cv
  }
  for (let i = 0; i < 4; i++) {
    const P = geom[i], k = S.stiffness[P.ax], c = s.c[i], cv = s.cv[i]
    const other = i ^ 1, sign = P.y > 0 ? 1 : -1
    const arb = S.antiRollStiffness[P.ax] * (c - s.c[other]) * 0.5   // each side takes half the bar's force
    const damp = (cv > 0 ? S.bumpDamping : S.reboundDamping)[P.ax]
    let F = (P.ax === "front" ? F0f : F0r) + k * c + damp * cv + arb
    if (c > S.maxCompression) F += S.bumpStop * (c - S.maxCompression)
    F = Math.max(0, F)
    s.F[i] = F; Fsum += F; Mx += P.y * F; My += P.l * F
    void sign
  }
  const Ix = ms * S.rollRadius ** 2, Iy = ms * S.pitchRadius ** 2
  const az = Fsum / ms - g
  const aph = (Mx + ms * aY * (S.cgHeight - S.rollCentre)) / Ix
  const ath = (My + ms * aX * (S.cgHeight - S.pitchCentre)) / Iy
  s.vz += az * h; s.vph += aph * h; s.vth += ath * h
  s.z += s.vz * h; s.ph += s.vph * h; s.th += s.vth * h
  // Tyre loads. A solid axle is a beam: the springs' left-right difference reaches the tyres scaled by
  // spring spacing / wheel track. Plus unsprung weight, the share of a_y carried by the links (roll
  // centre) and the share of a_x carried through the pitch centre.
  const tw = VEHICLE_DYNAMICS_CONFIG.track
  const latF = (ms * aY * S.rollCentre * (A.b / A.L)) / tw, latR = (ms * aY * S.rollCentre * (A.a / A.L)) / tw
  const lon = (ms * aX * S.pitchCentre) / A.L / 2
  const axle = (iL, sh, mu_, lat, dl) => {
    const mean = (s.F[iL] + s.F[iL + 1]) / 2, half = ((s.F[iL] - s.F[iL + 1]) / 2) * (2 * sh / tw)
    s.Fz[iL] = Math.max(0, mean + half + mu_ * g / 2 - lat + dl)
    s.Fz[iL + 1] = Math.max(0, mean - half + mu_ * g / 2 + lat + dl)
  }
  axle(0, S.springHalf.front, S.unsprung.front, latF, -lon)
  axle(2, S.springHalf.rear, S.unsprung.rear, latR, lon)
  // Driver's seat on the cab's air springs: a second, softer spring-damper excited by the frame.
  const st = s.seat, w = 2 * Math.PI * S.cabBounce.freq, z2 = 2 * S.cabBounce.damping * w, cb = S.cabBounce
  st.vr += (-w * w * (st.r - cb.roll * aY) - z2 * st.vr) * h; st.r += st.vr * h
  st.vp += (-w * w * (st.p + cb.pitch * aX) - z2 * st.vp) * h; st.p += st.vp * h
  st.vy += (-w * w * (st.y + cb.heave * az) - z2 * st.vy) * h; st.y += st.vy * h
}

function axleLoads(t, C, aX, aY) {
  const L = t.wb || 6.2, g = 9.81
  const tr = t.trailer, mk = tr ? (C.trailerEmpty + C.trailerCargo * tr.cargo.mass) * C.kingpinShare : 0
  const m = C.tractorMass + mk
  // Centre of mass: tractor's own, pulled back toward the fifth wheel by the kingpin load.
  const b = (C.tractorMass * C.cgAhead * L + mk * HITCH) / m, a = L - b
  const dLong = (m * aX * C.cgHeight) / L
  const Fzf = Math.max(0.15 * m * g * b / L, (m * g * b) / L - dLong)
  const Fzr = Math.max(0.15 * m * g * a / L, (m * g * a) / L + dLong)
  return { m, a, b, L, Fzf, Fzr, Iz: C.yawInertia * m * a * b, aY }
}

/** Lateral force of one axle: Pacejka-style; each side's own load (from the suspension) sets its
 *  grip through load sensitivity, so the loaded outside tyre bites and the unloaded inside one fades. */
function axleForce(alpha, FzL, FzR, static_, Ca, mu, C, sens = C.loadSensitivity) {
  const Fz = Math.max(1, FzL + FzR)
  const side = (f) => f * (1 - sens * Math.max(0, f / (static_ / 2) - 1))
  const muEff = Math.max(0.05, (mu * (side(FzL) + side(FzR))) / Fz)
  const B = Ca / (C.pacejkaC * muEff)
  return { F: -muEff * Fz * Math.sin(C.pacejkaC * Math.atan(B * alpha)), muEff }
}

/** Road height under the four spring corners (FL, FR, RL, RR), sampled at the wheels and taken in
 *  to the spring positions along the axle line. */
function cornerGround(t) {
  const S = SUSPENSION_CONFIG, A = axleLoads(t, VEHICLE_DYNAMICS_CONFIG, 0, 0), half = 1.02
  const fx = Math.sin(t.heading), fz = Math.cos(t.heading), lx = Math.cos(t.heading), lz = -Math.sin(t.heading)
  const at = (along, side) => groundAt(t.x + fx * along + lx * side, t.z + fz * along + lz * side).y
  const fl = at(A.L, half), fr = at(A.L, -half), rl = at(0, half), rr = at(0, -half)
  const fm = (fl + fr) / 2, rm = (rl + rr) / 2, sf = S.springHalf.front / half, sr = S.springHalf.rear / half
  return [fm + (fl - fm) * sf, fm + (fr - fm) * sf, rm + (rl - rm) * sr, rm + (rr - rm) * sr]
}
function groundRoll(s) { const S = SUSPENSION_CONFIG; return ((s.g[0] - s.g[1]) / (2 * S.springHalf.front) + (s.g[2] - s.g[3]) / (2 * S.springHalf.rear)) / 2 }
function groundPitch(t, s) { const A = axleLoads(t, VEHICLE_DYNAMICS_CONFIG, 0, 0); return ((s.g[0] + s.g[1]) - (s.g[2] + s.g[3])) / 2 / A.L }

/** Advance the truck by dt. input: { throttle 0..1, reverse 0..1, steer -1..1 (left +), handbrake } */
export function stepTruck(t, input, dt, blockedAt) {
  const WB = t.wb || 6.2
  const v = t.speed, av = Math.abs(v)
  const mass = t.trailer ? 1 + 0.6 * t.trailer.cargo.mass : 1

  const C = VEHICLE_DYNAMICS_CONFIG
  t.wheel ??= 0; t.vy ??= 0; t.r ??= 0; t.ax ??= 0; t.ay ??= 0
  // Steering wheel: turns toward the key at a steady rate and comes back when you let go. The
  // road-wheel angle follows it directly; at speed the keyboard lock shrinks gently, and the tyres
  // (not a clamp) decide how hard the truck can turn.
  const wheelRate = input.steer === 0 ? C.wheelReturn : C.wheelRate
  t.wheel += clamp(input.steer - t.wheel, -wheelRate * dt, wheelRate * dt)
  t.steer = t.wheel * C.maxSteer / (1 + (av / C.steerSpeed) ** 2)

  // Pedals.
  let throttle = 0, brake = 0
  if (input.throttle > 0) { if (v < -0.3) brake = 1; else throttle = input.throttle }
  if (input.reverse > 0) { if (v > 0.3) brake = 1; else throttle = -input.reverse }
  if (t.fuel <= 0) throttle = 0
  if (t.shift > 0) { t.shift -= dt; throttle *= 0.55 }
  t.throttle = throttle; t.brake = brake

  // Forces, as accelerations.
  const front = groundAt(t.x + Math.sin(t.heading) * WB, t.z + Math.cos(t.heading) * WB)
  const rear = groundAt(t.x, t.z)
  t.paved = front.paved || rear.paved
  const slope = (front.y - rear.y) / WB
  let accel = 0
  const fx = t.fx || NO_TUNE
  if (throttle > 0) accel += throttle * 3.1 * fx.power * Math.pow(Math.max(0, 1 - v / (VMAX * fx.top)), 0.35) / mass
  if (throttle < 0 && v > -4.5) accel += throttle * 1.3 / mass
  accel -= 9.81 * slope * 0.55
  let decel = 0.1 + 0.00042 * v * v + (throttle === 0 ? 0.3 : 0)
  if (!t.paved) decel += 0.8 + av * 0.05
  if (front.wet || rear.wet) decel += 3 + av * 0.3
  if (brake) decel += 6.2 / Math.sqrt(mass)
  // Tyre limits from the live loads: the drive tandem can't push harder than μ·F_z, nor brake past μ·g.
  if (t.susp) {
    const muNow = (front.wet || rear.wet) ? C.muWet : t.paved ? C.mu : C.muGravel
    const Am = axleLoads(t, C, 0, 0).m
    if (throttle > 0) accel = Math.min(accel, (muNow * (t.susp.Fz[2] + t.susp.Fz[3])) / Am)
    if (brake) decel = Math.min(decel, muNow * 9.81 + 0.6)
  }
  if (input.handbrake) decel += 7
  let nv = v + accel * dt
  const dv = decel * dt
  if (Math.abs(nv) <= dv && throttle === 0) nv = 0
  else nv -= Math.sign(nv) * Math.min(dv, Math.abs(nv))
  t.speed = nv
  t.ax = (nv - v) / Math.max(dt, 1e-4)

  // Lateral and yaw dynamics in fixed substeps.
  const prev = { x: t.x, z: t.z, heading: t.heading, tr: t.trailer && { ...t.trailer } }
  const mu = (front.wet || rear.wet) ? C.muWet : t.paved ? C.mu : C.muGravel
  const n = Math.min(C.maxSubsteps, Math.max(1, Math.ceil(dt / C.substep))), h = dt / n
  const d = t.steer
  let tele = null
  const G1 = cornerGround(t)
  if (!t.susp || t.susp.c.some((c) => Math.abs(c) > 0.6) || G1.some((g, i) => Math.abs(g - t.susp.g[i]) > 1.5)) suspInit(t, G1)
  const S = t.susp, G0 = S.g.slice(), Gi = [0, 0, 0, 0]
  for (let i = 0; i < 4; i++) S.gv[i] = (G1[i] - G0[i]) / Math.max(dt, 1e-4)
  for (let i = 0; i < n; i++) {
    const vx = nv
    const A = axleLoads(t, C, t.ax, t.ay)
    // Suspension first: its tyre loads are what the tyres below grip with.
    for (let j = 0; j < 4; j++) Gi[j] = G0[j] + (G1[j] - G0[j]) * ((i + 1) / n)
    suspStep(t, A, Gi, clamp(t.ax, -9, 9), clamp(t.ay, -9, 9), h)
    A.Fzf = S.Fz[0] + S.Fz[1]; A.Fzr = S.Fz[2] + S.Fz[3]
    // Kinematic reference: no slip at either axle.
    const rK = (vx / A.L) * Math.tan(d), vyK = rK * A.b
    const w = clamp((vx - C.blendLo) / (C.blendHi - C.blendLo), 0, 1)
    if (w > 0) {
      const af = Math.atan2(t.vy + A.a * t.r, vx) - d, ar = Math.atan2(t.vy - A.b * t.r, vx)
      const sf = (A.m * 9.81 * A.b) / A.L, sr = (A.m * 9.81 * A.a) / A.L
      const f = axleForce(af, S.Fz[0], S.Fz[1], sf, C.corneringFront, mu, C)
      const r = axleForce(ar, S.Fz[2], S.Fz[3], sr, C.corneringRear, mu, C, C.loadSensitivityRear)
      const vyDot = (f.F * Math.cos(d) + r.F) / A.m - vx * t.r
      const rDot = (A.a * f.F * Math.cos(d) - A.b * r.F) / A.Iz
      // Semi-implicit Euler: velocities first, then positions with the new velocities.
      t.vy += vyDot * h; t.r += rDot * h
      t.ay = (f.F * Math.cos(d) + r.F) / A.m
      const Kus = (A.m / A.L) * (A.b / (C.corneringFront * A.Fzf) - A.a / (C.corneringRear * A.Fzr))
      // Lateral authority check: impulse the tyres apply this substep vs the impulse that would cancel v_y.
      const Fy = f.F * Math.cos(d) + r.F
      tele = { vx, vy: t.vy, af, ar, Fyf: f.F, Fyr: r.F, Fzf: A.Fzf, Fzr: A.Fzr, r: t.r, K: Kus, mu: mu,
        beta: Math.atan2(t.vy, Math.max(0.1, vx)), reqImp: A.m * Math.abs(t.vy), appImp: Math.abs(Fy) * h,
        Ceff: (Math.abs(af) > 1e-4 ? Math.abs(f.F / af) : C.corneringFront * A.Fzf) + (Math.abs(ar) > 1e-4 ? Math.abs(r.F / ar) : C.corneringRear * A.Fzr) }
    }
    // Blend toward the kinematic state at low speed (and in reverse).
    t.vy = lerp(vyK, t.vy, w); t.r = lerp(rK, t.r, w)
    if (w === 0) { t.ay = vx * rK; tele = { vx, af: 0, ar: 0, Fyf: 0, Fyr: 0, Fzf: A.Fzf, Fzr: A.Fzr, r: rK, K: 0, mu } }
    t.heading += t.r * h
    // The position is the drive-axle middle: its sideways speed is v_y - b·r.
    const lat = t.vy - A.b * t.r
    const fx = Math.sin(t.heading), fz = Math.cos(t.heading), lx = Math.cos(t.heading), lz = -Math.sin(t.heading)
    t.x += (fx * vx + lx * lat) * h
    t.z += (fz * vx + lz * lat) * h
  }
  S.g = G1
  if (tele) Object.assign(tele, { c: S.c.slice(), Fz: S.Fz.slice(), roll: S.ph - groundRoll(S), pitch: S.th - groundPitch(t, S) })
  t.tele = tele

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
        t.vy = 0; t.r = 0
        if (t.susp) t.susp.vth += clamp(nv, -6, 6) * 0.05   // the jolt pitches the body
        break
      }
    }
    // A turn that is blocked on its own (the cab corner brushing a post) must not lock the wheel:
    // if only the new heading is blocked, the truck still turns away from what it touches.
    if (t.impact && Math.abs(nv) > 0.01) {
      const turned = wrap(prev.heading + (nv / WB) * Math.tan(t.steer) * dt)   // kinematic turn
      const save = { x: t.x, z: t.z, heading: t.heading }
      t.heading = turned
      if (hullPoints(t).some(([px, pz]) => blockedAt(px, pz))) Object.assign(t, save)
    }
  }

  // Engine and automatic gearbox (for the gauges and the engine sound).
  if (nv >= -0.05) {
    const rpmFor = (g) => 650 + (Math.abs(nv) / GEAR_TOP[g - 1]) * 1450
    if (rpmFor(t.gear) > 1780 && t.gear < 12) { t.gear++; t.shift = (t.fx || NO_TUNE).shift }
    else if (t.gear > 1 && rpmFor(t.gear) < 1050) { t.gear--; t.shift = 0.2 }
  } else t.gear = 1
  let targetRpm = 650 + (av / GEAR_TOP[t.gear - 1]) * 1450
  if (Math.abs(throttle) > 0 && av < 1) targetRpm = Math.max(targetRpm, 1000 + Math.abs(throttle) * 300)
  if (t.shift > 0) targetRpm *= 0.85
  t.rpm = lerp(t.rpm, clamp(targetRpm, 600, 2100), 1 - Math.exp(-dt * 6))

  // Fuel and odometer.
  t.fuel = Math.max(0, t.fuel - 0.027 * (t.fx || NO_TUNE).fuel * (0.3 + Math.max(0, throttle)) * (0.7 + 0.3 * mass) * av * dt)
  t.odo += av * dt

  // Ride height, pitch and roll come from the sprung body (suspension state). The model's origin is
  // the drive-axle middle, b behind the centre of mass. Wheels stay on the road (see syncTruckView).
  const k = 1 - Math.exp(-dt * 10)
  { const Ab = axleLoads(t, C, 0, 0).b
    t.pitch = S.th; t.roll = S.ph
    t.y = S.z - Ab * S.th }
  if (t.trailer) {
    const tr = t.trailer, h = hitchOf(t)
    const hy = t.y + Math.sin(t.pitch) * HITCH, ay = groundAt(tr.x, tr.z).y
    tr.y = hy
    tr.pitch = lerp(tr.pitch, Math.atan2(hy - ay, LT), k)
    // Trailer roll: its own springs and the cargo's height, driven by its lateral acceleration
    // (v · its yaw rate), coupled to the tractor's roll through the fifth wheel.
    const TR = SUSPENSION_CONFIG.trailerRoll, mt = VEHICLE_DYNAMICS_CONFIG.trailerEmpty + VEHICLE_DYNAMICS_CONFIG.trailerCargo * tr.cargo.mass
    const rate = wrap(tr.heading - (tr.lastHeading ?? tr.heading)) / Math.max(dt, 1e-4); tr.lastHeading = tr.heading
    const ayT = clamp(nv * rate, -9, 9), Ix = mt * TR.radius ** 2
    tr.roll ??= 0; tr.vroll ??= 0
    const hcg = 1.6 + 0.4 * tr.cargo.mass
    const nsub = Math.max(1, Math.ceil(dt / (1 / 240))), hh = dt / nsub
    for (let i = 0; i < nsub; i++) {
      const M = -TR.stiffness * (tr.roll - t.roll * 0.5) - TR.damping * tr.vroll + mt * ayT * (hcg - TR.rollCentre)
      tr.vroll += (M / Ix) * hh; tr.roll += tr.vroll * hh
    }
    void h
  }
  t.wheelSpin += (nv / (t.wheelR || 0.553)) * dt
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

/** The instrument cluster: speedometer and tachometer with ticks, plus small fuel and air gauges. */
function gaugeFace() {
  const c = document.createElement("canvas"); c.width = 640; c.height = 256
  const g = c.getContext("2d")
  g.fillStyle = "#0c0d0f"; g.fillRect(0, 0, 640, 256)
  const dial = (cx, cy, r, from, to, major, label, needle) => {
    g.fillStyle = "#16181b"; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill()
    g.strokeStyle = "#8a8f96"; g.lineWidth = 3; g.stroke()
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25
    for (let i = 0; i <= major * 2; i++) {
      const a = a0 + (a1 - a0) * (i / (major * 2)), big = i % 2 === 0
      g.strokeStyle = "#f2efe6"; g.lineWidth = big ? 3 : 1.5
      g.beginPath(); g.moveTo(cx + Math.cos(a) * r * (big ? 0.78 : 0.85), cy + Math.sin(a) * r * (big ? 0.78 : 0.85))
      g.lineTo(cx + Math.cos(a) * r * 0.93, cy + Math.sin(a) * r * 0.93); g.stroke()
      if (big) {
        g.fillStyle = "#f2efe6"; g.font = `bold ${Math.round(r * 0.16)}px Arial`; g.textAlign = "center"; g.textBaseline = "middle"
        g.fillText(String(Math.round(from + (to - from) * (i / (major * 2)))), cx + Math.cos(a) * r * 0.62, cy + Math.sin(a) * r * 0.62)
      }
    }
    g.fillStyle = "#ffb347"; g.font = `${Math.round(r * 0.13)}px Arial`; g.fillText(label, cx, cy + r * 0.45)
    const a = a0 + (a1 - a0) * needle
    g.strokeStyle = "#ff5a2a"; g.lineWidth = 4; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * r * 0.8, cy + Math.sin(a) * r * 0.8); g.stroke()
    g.fillStyle = "#2a2d31"; g.beginPath(); g.arc(cx, cy, r * 0.09, 0, Math.PI * 2); g.fill()
  }
  dial(170, 128, 112, 0, 80, 4, "MPH", 0.0)
  dial(470, 128, 112, 0, 25, 5, "RPM ×100", 0.28)
  dial(320, 78, 46, 0, 1, 1, "FUEL", 0.8)
  dial(320, 190, 46, 0, 150, 1, "AIR PSI", 0.82)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false
  t.repeat.x = -1; t.offset.x = 1 // the Gauges plane's u runs right to left as seen from the seat
  return t
}

/** Digital instrument cluster: speed and rpm arcs, gear, fuel and air. */
function drawCluster(g, t) {
  const W = 512, H = 256, mph = t ? Math.abs(t.speed) * 2.237 : 0, rpm = t ? t.rpm : 650
  g.fillStyle = "#06090d"; g.fillRect(0, 0, W, H)
  const arc = (cx, v, max, label, unit, col) => {
    const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2, r = 92
    g.lineWidth = 12; g.lineCap = "round"
    g.strokeStyle = "#1b2430"; g.beginPath(); g.arc(cx, 140, r, a0, a1); g.stroke()
    g.strokeStyle = col; g.beginPath(); g.arc(cx, 140, r, a0, a0 + (a1 - a0) * Math.min(1, v / max)); g.stroke()
    g.fillStyle = "#e8eef4"; g.font = "bold 46px Arial"; g.textAlign = "center"; g.textBaseline = "middle"; g.fillText(String(Math.round(v)), cx, 140)
    g.fillStyle = "#7f8fa0"; g.font = "16px Arial"; g.fillText(unit, cx, 178); g.fillText(label, cx, 40)
  }
  arc(118, mph, 80, "SPEED", "mph", mph > 65 ? "#ff5a3c" : "#4fb3ff")
  arc(394, rpm / 100, 25, "ENGINE", "rpm ×100", rpm > 1900 ? "#ff5a3c" : "#ffb347")
  g.fillStyle = "#e8eef4"; g.font = "bold 40px Arial"; g.textAlign = "center"
  g.fillText(t ? (t.speed < -0.05 || t.throttle < 0 ? "R" : t.speed < 0.3 && !t.throttle ? "N" : String(t.gear)) : "N", 256, 120)
  g.fillStyle = "#7f8fa0"; g.font = "14px Arial"; g.fillText("GEAR", 256, 82)
  const bar = (y, f, label) => { g.fillStyle = "#1b2430"; g.fillRect(206, y, 100, 8); g.fillStyle = f < 0.2 ? "#ff5a3c" : "#5fd38a"; g.fillRect(206, y, 100 * f, 8); g.fillStyle = "#7f8fa0"; g.font = "12px Arial"; g.fillText(label, 256, y - 8) }
  bar(176, t ? Math.max(0, Math.min(1, t.fuel / TANK)) : 1, "FUEL")
  bar(214, 0.85, "AIR")
}
/** Centre screen: a dark navigation map with the road ahead, the time and the outside temperature. */
function drawInfotainment(g, t) {
  const W = 512, H = 256
  g.fillStyle = "#0b1118"; g.fillRect(0, 0, W, H)
  g.fillStyle = "#121c26"; g.fillRect(0, 0, W, 30)
  g.fillStyle = "#cfd8e2"; g.font = "15px Arial"; g.textBaseline = "middle"; g.textAlign = "left"; g.fillText("NAV", 12, 15)
  g.textAlign = "right"; g.fillText("48°F", W - 12, 15)
  // A stylised map that drifts with the truck's heading.
  const h = t ? t.heading : 0
  g.save(); g.translate(W / 2, 170)
  g.strokeStyle = "#22303d"; g.lineWidth = 2
  for (let i = -6; i <= 6; i++) { g.beginPath(); g.moveTo(i * 45 + ((t ? t.odo : 0) * 0.5) % 45, -150); g.lineTo(i * 45 + ((t ? t.odo : 0) * 0.5) % 45, 100); g.stroke() }
  g.strokeStyle = "#3a4b5c"; g.lineWidth = 10; g.beginPath(); g.moveTo(-260, 40); g.quadraticCurveTo(0, -40, 260, -120); g.stroke()
  g.strokeStyle = "#ff8a3a"; g.lineWidth = 6; g.beginPath(); g.moveTo(0, 60); g.lineTo(0, -40); g.quadraticCurveTo(10, -100, 120, -130); g.stroke()
  g.fillStyle = "#4fb3ff"; g.beginPath(); g.moveTo(0, 30); g.lineTo(-12, 56); g.lineTo(12, 56); g.closePath(); g.fill()
  g.restore()
  g.fillStyle = "rgba(10,16,22,0.85)"; g.fillRect(12, H - 52, 200, 40)
  g.fillStyle = "#e8eef4"; g.font = "bold 18px Arial"; g.textAlign = "left"; g.fillText(t ? `${(t.odo / 1609).toFixed(1)} mi driven` : "Ready", 22, H - 32)
}

/** Truck model from TRUCKS. Origin: ground under the middle of the drive axles; +z forward. */
export function createTruckView(spec = TRUCKS[0], color = spec.paint) {
  const g = new THREE.Group()
  const spinners = [], steer = [], cabGlass = [], screens = []

  // Cab interior: Neon's Interior and SteeringWheel parts, moved in here once the model loads.
  // Only shown in the cab camera. The gauge cluster gets a lit dial face.
  const inside = new THREE.Group()
  const gaugeMat = new THREE.MeshBasicMaterial({ map: gaugeFace() })
  const wheelSpin = new THREE.Group()
  inside.visible = false
  g.add(inside)

  // The player's lamps are their own materials, so brake lights don't light up the traffic.
  const headMat = MAT.head.clone(), tailMat = MAT.tail.clone()
  headMat.side = tailMat.side = THREE.DoubleSide
  // Finishes from the shared truck material library (js/truck-materials.js) with this truck's
  // overrides. Detail and wear are computed in the truck's own frame (root = its inverse matrix).
  const root = { value: new THREE.Matrix4() }
  const finish = createTruckMaterials(spec.materials || {}, root)
  finish.paint.color.set(color)
  for (const r of ["dashTop", "plastic", "softTouch", "trimDark", "metalTrim", "leather", "fabric", "headliner"]) finish[r].userData.envScale = 0.35
  finish.glassInside.userData.envScale = 0.12
  const shiny = [...Object.values(finish), ...TRAILER_MATS]
  const ready = new GLTFLoader().loadAsync(new URL("../" + spec.url, import.meta.url).href).then((gltf) => {
    if (view.disposed) return
    gltf.scene.scale.setScalar(spec.scale)
    model = gltf.scene
    gltf.scene.traverse((o) => {
      if (o.isMesh) {
        o.castShadow = true
        o.receiveShadow = true
        // Each downloaded model's own material names map to a finish (spec.roles).
        const role = spec.roles[o.material.name] || o.material.name.toLowerCase()
        const own = finish[role]
        // Some panels of the downloaded model face inward, so keep its double-sided setting.
        if (own) { if (o.material.side === THREE.DoubleSide) own.side = THREE.DoubleSide; o.material = own }
        else patchMaterial(o.material, { root })   // the model's own finish, still visible in the debug views
        if (/^Head(L|R|light|lamp)?\d*$/i.test(o.name) || spec.head.includes(o.material.name)) o.material = headMat
        if (o.name.startsWith("Tail")) o.material = tailMat
      }
      // The cab camera sits behind this glass; its sky reflection would wash out the whole view.
      if (o.isMesh && (o.material === finish.glass || /^(Windshield|DoorGlass)/.test(o.name))) cabGlass.push(o)
      if (o.name.startsWith("Spin")) spinners.push(o)
      if (o.name === "SteerL" || o.name === "SteerR") steer.push(o)
    })
    g.add(gltf.scene)
    const interior = gltf.scene.getObjectByName("Interior"), wheel = gltf.scene.getObjectByName("SteeringWheel")
    // Cab parts get their finish by name (Dash, Seat, Switch… see INTERIOR_ROLES); the nearest named
    // ancestor counts, so a part's sub-meshes share its finish. Baked AO comes from vertex colours.
    for (const part of [interior, wheel]) part?.traverse((o) => {
      if (!o.isMesh || o.name === "Gauges") return
      let n = o; while (n && n !== part && interiorRole(n.name) === "plastic" && n.parent) n = n.parent
      const role = interiorRole(n.name)
      o.material = withAO(finish[role], o.geometry)
    })
    inside.scale.setScalar(spec.scale)
    for (const part of [interior, wheel]) if (part) inside.add(part)
    // Digital cluster (Display) and centre screen (Screen): drawn canvases, lit from behind.
    for (const [name, draw] of [["Display", drawCluster], ["Screen", drawInfotainment]]) {
      const m = inside.getObjectByName(name)
      if (!m?.isMesh) continue
      const c = document.createElement("canvas"); c.width = 512; c.height = 256
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false; tex.anisotropy = 4; tex.wrapS = THREE.RepeatWrapping; tex.repeat.x = -1 // model UVs run right-to-left
      m.material = new THREE.MeshStandardMaterial({ color: "#000", roughness: 0.15, metalness: 0, emissive: "#fff", emissiveMap: tex, emissiveIntensity: 0.85 })
      screens.push({ c, tex, draw, mat: m.material })
      draw(c.getContext("2d"), null)
      tex.needsUpdate = true
    }
    const gauges = gltf.scene.getObjectByName("Gauges") || inside.getObjectByName("Gauges")
    if (gauges?.isMesh) { if (spec.ownCluster) gauges.visible = false; else gauges.material = gaugeMat }
    if (wheel) { wheel.rotation.x = -0.35; view.wheelSpin = wheel }
  })

  // Two dipped heads, plus a wide dim fill so the road in front of the bumper is visible.
  const [bx, by, bz] = spec.beam
  const beams = [-bx, bx].map((x) => {
    const beam = new THREE.SpotLight("#fff1d4", 0, 78, 0.46, 0.42, 1.15)
    beam.position.set(x, by, bz)                    // just ahead of the headlamps
    beam.target.position.set(x * 0.25, -2.5, 46)
    g.add(beam, beam.target)
    return beam
  })
  const fill = new THREE.SpotLight("#e7eef8", 0, 28, 1.15, 0.85, 1.5)
  fill.position.set(0, by + 0.15, bz + 0.2)
  fill.target.position.set(0, -0.4, 16)
  g.add(fill, fill.target)

  /** The truck's finishes reflect the current sky a little more strongly than the landscape does. */
  const setEnv = (env) => {
    for (const m of shiny) {
      m.envMap = env; m.envMapIntensity = m.userData.envScale ?? 1.0
      if (!m.userData.env) { m.needsUpdate = true; m.userData.env = true }
    }
  }
  let model = null
  const setPaint = (c) => finish.paint.color.set(c)
  const rimBase = finish.rim && finish.rim.color.clone()
  const setRim = (c) => { if (finish.rim) finish.rim.color.set(c || rimBase) }
  // Cab extras, only seen from the cab camera. Mount points per truck (spec.mounts) or guessed from the eye.
  const extras = new THREE.Group(); inside.add(extras)
  const setExtras = (freshener, pillow) => {
    for (const o of [...extras.children]) { extras.remove(o); o.traverse((m) => { if (m.isMesh) { m.geometry.dispose(); m.material.dispose() } }) }
    const [ex, ey, ez] = spec.eye, M = spec.mounts || {}
    if (freshener) {
      const sh = new THREE.Shape([[0, 0.11], [0.03, 0.07], [0.018, 0.07], [0.04, 0.035], [0.024, 0.035], [0.05, 0], [-0.05, 0], [-0.024, 0.035], [-0.04, 0.035], [-0.018, 0.07], [-0.03, 0.07]].map(([x, y]) => new THREE.Vector2(x, y)))
      const tree = new THREE.Mesh(new THREE.ShapeGeometry(sh), new THREE.MeshStandardMaterial({ color: freshener, roughness: 0.9, side: THREE.DoubleSide }))
      const cord = new THREE.Mesh(new THREE.CylinderGeometry(0.002, 0.002, 0.12, 4), new THREE.MeshBasicMaterial({ color: "#222" }))
      const f = new THREE.Group(); tree.position.y = -0.23; cord.position.y = -0.06
      f.add(tree, cord); f.position.set(...(M.freshener || [ex * 0.15, ey + 0.28, ez + 0.75])); f.rotation.y = 0.5
      f.userData.swing = true
      extras.add(f)
    }
    if (pillow) {
      const geo = () => { const g2 = new THREE.SphereGeometry(0.5, 20, 12); g2.scale(0.46, 0.3, 0.13); return g2 }
      const mat = () => new THREE.MeshStandardMaterial({ color: pillow, roughness: 0.95 })
      const seat = new THREE.Mesh(geo(), mat())
      seat.position.set(...(M.seat || [-ex, ey - 0.55, ez - 0.28])); seat.rotation.x = -0.28
      const bed = new THREE.Mesh(geo(), mat())
      bed.position.set(...(M.bed || [0.5, ey - 0.95, ez - 1.45])); bed.rotation.x = -Math.PI / 2 + 0.15
      extras.add(seat); if (M.bed !== null) extras.add(bed)
    }
  }
  /** Frees the model when you switch trucks (the shared trailer finishes stay). */
  const dispose = () => {
    view.disposed = true
    model?.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); for (const m of [].concat(o.material)) if (!TRAILER_MATS.includes(m)) { for (const k of ["map", "normalMap", "roughnessMap", "metalnessMap", "emissiveMap"]) m[k]?.dispose(); m.dispose() } } })
    for (const m of Object.values(finish)) { m.userData.aoTwin?.dispose(); m.dispose() }
    headMat.dispose(); tailMat.dispose(); gaugeMat.map.dispose(); gaugeMat.dispose()
    for (const sc of screens) { sc.tex.dispose(); sc.mat.dispose() }
    for (const l of [...beams, fill]) l.dispose()
  }
  /** In the cab camera the outside glass would mirror the sky over everything: swap in the light inside glass. */
  const setCabView = (on) => { for (const m of cabGlass) { m.userData.outside ??= m.material; m.material = on ? finish.glassInside : m.userData.outside } }
  /** Redraw the cab screens with the truck's state (a few times a second, only when the cab is shown). */
  let screenAt = 0
  const updateScreens = (t, now) => {
    if (!screens.length || now - screenAt < 0.12) return
    screenAt = now
    for (const sc of screens) { sc.draw(sc.c.getContext("2d"), t); sc.tex.needsUpdate = true }
  }
  const view = { group: g, spec, spinners, steer, cabGlass, inside, wheelSpin, beams, fill, headMat, tailMat, ready, setEnv, setPaint, setRim, setExtras, extras, setCabView, updateScreens, root, dispose }
  return view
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
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.flipY = false // glTF UVs
    return t
  })() })
}

/** Neon's trailers (models/trailers.glb): roots Box, Reefer, Flatbed and Tanker; the flatbed carries
 *  Load_Lumber, Load_Steel or Load_Trees. Loaded once, then cloned per job (geometry shared). */
let trailerKit = null
const KIT_GEO = new Set()
const trailerFinish = {
  chrome: new THREE.MeshPhysicalMaterial({ name: "chrome", color: "#eef1f4", metalness: 1, roughness: 0.08 }),
  rim: new THREE.MeshPhysicalMaterial({ name: "rim", color: "#dfe3e6", metalness: 1, roughness: 0.18, clearcoat: 0.5, clearcoatRoughness: 0.1 }),
  metal: new THREE.MeshStandardMaterial({ name: "metal", color: "#9aa0a6", metalness: 0.85, roughness: 0.38 }),
  dark: new THREE.MeshStandardMaterial({ name: "dark", color: "#1b1d20", metalness: 0.3, roughness: 0.6 }),
  rubber: new THREE.MeshStandardMaterial({ name: "rubber", color: "#141414", roughness: 0.93 }),
}
export const TRAILER_MATS = Object.values(trailerFinish)
function loadTrailerKit() {
  trailerKit ??= new GLTFLoader().loadAsync(new URL("../models/trailers.glb", import.meta.url).href).then((gltf) => {
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      KIT_GEO.add(o.geometry)
      o.castShadow = o.receiveShadow = true
      const n = o.material.name
      if (trailerFinish[n]) o.material = trailerFinish[n]
      else if (n === "tail") o.material = MAT.tail
      else if (n === "amber") o.material = MAT.amber
    })
    return gltf.scene
  })
  return trailerKit
}

/** Trailer model. Origin: ground under the kingpin; the trailer extends toward -z. */
export function createTrailerView(cargo) {
  const g = new THREE.Group(), spinners = []
  const kind = { box: "Box", reefer: "Reefer", flatbed: "Flatbed" }[cargo.trailer] || "Tanker"
  const load = cargo.load && "Load_" + cargo.load[0].toUpperCase() + cargo.load.slice(1)
  const livery = trailerSide(cargo)
  const ready = loadTrailerKit().then((kit) => {
    if (g.userData.disposed) return
    const body = kit.getObjectByName(kind).clone(true)
    body.position.set(0, 0, 0)
    body.traverse((o) => {
      if (o.name.startsWith("Load_")) o.visible = o.name === load
      if (o.name.startsWith("Spin")) spinners.push(o)
      if (o.isMesh && o.material.name === "Livery") o.material = livery
      // The milk and diesel tanks differ only by a touch of sheen: brushed steel for food grade.
      if (o.isMesh && kind === "Tanker" && o.material === trailerFinish.chrome && cargo.name === "Milk") o.material = trailerFinish.metal
    })
    g.add(body)
  })
  return { group: g, spinners, livery, ready }
}

/** Free a trailer's own textures and materials; the model's geometry is shared by every trailer. */
const SHARED_GEO = new Set([wheelGeo, rimGeo]), SHARED_MAT = new Set([...Object.values(MAT), ...TRAILER_MATS])
export function disposeTrailerView(v) {
  v.group.userData.disposed = true
  v.group.traverse((o) => {
    if (!o.isMesh) return
    if (!SHARED_GEO.has(o.geometry) && !KIT_GEO.has(o.geometry)) o.geometry.dispose()
    for (const m of [].concat(o.material)) if (!SHARED_MAT.has(m)) { if (m.map) m.map.dispose(); m.dispose() }
  })
  if (v.livery) { v.livery.map?.dispose(); v.livery.dispose() }
}

/** Where a wheel node sits on the rig: front or rear, its side offset (left +), its rest height, and
 *  the factor from metres in the rig's frame to its parent's local units. */
function wheelSlot(root, node, frontFrom) {
  const p = root.worldToLocal(node.getWorldPosition(new THREE.Vector3()))
  const ws = new THREE.Vector3(), rs = new THREE.Vector3()
  node.parent.getWorldScale(ws); root.getWorldScale(rs)
  return { front: p.z > frontFrom, side: p.x, base: node.position.y, k: rs.y / ws.y }
}

export function syncTruckView(view, t, trailerView) {
  const g = view.group
  g.position.set(t.x, t.y, t.z)
  g.rotation.set(-t.pitch, t.heading, t.roll, "YXZ")
  g.updateMatrixWorld(); view.root?.value.copy(g.matrixWorld).invert()   // material detail stays on the truck
  view.updateScreens?.(t, performance.now() / 1000)
  for (const s of view.spinners) s.rotation.x = t.wheelSpin
  // Unsprung: each wheel stays on the road while the body moves on its springs. A solid axle, so a
  // wheel's travel is the axle's mean travel plus its roll, scaled out from the springs to the wheel.
  if (t.susp) {
    g.updateMatrixWorld()
    if (view.corners?.length !== view.spinners.length) view.corners = view.spinners.map((s) => wheelSlot(g, s, (t.wb || 6.2) * 0.5))
    const S = SUSPENSION_CONFIG, c = t.susp.c
    view.spinners.forEach((s, i) => {
      const W = view.corners[i], a = W.front ? 0 : 2, sh = W.front ? S.springHalf.front : S.springHalf.rear
      const mean = (c[a] + c[a + 1]) / 2, diff = (c[a] - c[a + 1]) / 2
      const travel = clamp(mean + diff * (W.side / sh), -S.maxDroop, S.maxCompression)
      s.position.y = W.base + travel * W.k
    })
  }
  // Ackermann: the inner front wheel turns tighter than the outer one (same turn centre).
  { const L = t.wb || 6.2, d = t.steer, half = 1.02
    const inner = Math.abs(d) < 1e-4 ? d : Math.atan(L / (L / Math.tan(Math.abs(d)) - half)) * Math.sign(d)
    const outer = Math.abs(d) < 1e-4 ? d : Math.atan(L / (L / Math.tan(Math.abs(d)) + half)) * Math.sign(d)
    for (const p of view.steer) p.rotation.y = (p.name === "SteerL") === (d > 0) ? inner : outer }
  view.wheelSpin.rotation.z = -t.steer * 6
  if (trailerView && t.trailer) {
    const tr = t.trailer, h = hitchOf(t)
    trailerView.group.position.set(h.x, tr.y, h.z)
    trailerView.group.rotation.set(-tr.pitch, tr.heading, tr.roll || 0, "YXZ")
    for (const s of trailerView.spinners) s.rotation.x = t.wheelSpin
    trailerView.group.updateMatrixWorld()
    if (trailerView.corners?.length !== trailerView.spinners.length) trailerView.corners = trailerView.spinners.map((s) => wheelSlot(trailerView.group, s, 1e9))
    trailerView.spinners.forEach((s, i) => { const W = trailerView.corners[i]; s.position.y = W.base - W.side * (tr.roll || 0) * W.k })
  }
}
