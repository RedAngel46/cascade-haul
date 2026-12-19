// Highways and roundabouts: scanned asphalt with painted lines that wear where the tyres run,
// gravel shoulders on a low embankment, steel guardrails where the ground drops away, and a
// proper roundabout in every town (truck apron, curbs, splitter islands, yield lines, signs).
// Everything here is built from data world.js passes in, so this file has no world state.
import * as THREE from "three"
import { surfaceMaterial, tex, addGrime } from "./surfaces.js"

export const LANE_W = 3.75          // one traffic lane
export const LANES = 2              // lanes each way
export const EDGE_W = LANE_W * LANES // centre line to the white edge line
export const ROAD_HALF = EDGE_W + 2.5 // plus a paved shoulder
export const RING_IN = 17.6, RING_OUT = 30, APRON_IN = 13.2, WALK = 33
const PAINT = /* glsl */ `
  #define BAND( v, a, b, w ) ( smoothstep( (a) - (w), (a) + (w), v ) - smoothstep( (b) - (w), (b) + (w), v ) )
  vec3 paintWhite = vec3( 0.78, 0.78, 0.75 ), paintYellow = vec3( 0.72, 0.46, 0.05 );
  float paintWear( vec2 p ) { return ( 0.5 + 0.5 * smoothstep( 0.18, 0.7, surfFbm( p ) ) ) * ( 0.82 + 0.18 * surfNoise( vSurfXZ * 11.0 ) ); }
`

// --- Highway surface ----------------------------------------------------------------------

/** Asphalt with the lines painted in the shader, from each vertex's place on the road:
 *  lane = (metres across from the centre line, metres along, no-passing 0/1, metres from the
 *  nearer town centre, signed + at the road's start and - at its end). */
export function roadMaterial() {
  return surfaceMaterial("asphalt", {
    tile: 5, color: "#9a9a9a", roughness: 1, normalScale: 0.9, macro: 0.16, key: "road",
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    hooks: {
      vertexPars: "attribute vec4 lane;\nvarying vec4 vLane;",
      vertex: "vLane = lane;",
      fragmentPars: "varying vec4 vLane;\n" + PAINT,
      fragment: /* glsl */ `
        float rx = vLane.x, rs = vLane.y, hd = abs( vLane.w ), ax = abs( rx );
        if ( hd < 29.6 ) discard;                       // the roundabout draws its own mouth
        float fx = max( fwidth( rx ), 0.003 ), fs = max( fwidth( rs ), 0.003 );
        float entering = step( 0.0, rx * vLane.w );     // the lane heading into town
        float near = 1.0 - smoothstep( 31.0, 64.0, hd );
        // Lines: white edges (flaring out by the roundabout), yellow centre: dashed where you
        // may pass, double where you may not, opening into a painted island at the roundabout.
        float edgeAt = ${EDGE_W.toFixed(2)} + near * 0.7;
        float white = BAND( ax, edgeAt, edgeAt + 0.15, fx );
        // The island has a rounded nose a couple of metres short of the circle.
        float ih = max( 0.18, 1.3 * near * sqrt( clamp( ( hd - 31.9 ) / 1.4, 0.0, 1.0 ) ) );
        float dash = BAND( fract( rs / 12.0 ), 0.0, 0.25, fs / 12.0 );
        // Four-lane highway: always a double yellow centre line, dashed white between the two lanes each way.
        float centre = mix( BAND( ax, 0.1, 0.22, fx ), BAND( ax, ih - 0.12, ih, fx ), step( 0.001, near ) ) * step( 31.9, hd );
        float laneLine = BAND( ax, ${LANE_W.toFixed(2)} + 0.1 * near - 0.06, ${LANE_W.toFixed(2)} + 0.1 * near + 0.06, fx ) * mix( dash, 1.0, near ) * step( 31.9, hd );
        float inside = step( 0.32, ih ) * ( 1.0 - smoothstep( ih - 0.16 - fx, ih - 0.16 + fx, ax ) );
        float hatch = inside * BAND( fract( ( rs * sign( vLane.w ) + ax ) / 1.6 ), 0.0, 0.22, fs / 1.6 + fx );
        // Yield teeth across the lane that enters the roundabout.
        float tv = ( hd - 30.9 ) / 0.75, tu = fract( ( ax - ih ) / 0.9 ) * 0.9;
        float teeth = entering * step( 0.0, tv ) * step( tv, 1.0 ) * step( ih + 0.15, ax ) * step( ax, edgeAt - 0.1 )
          * ( 1.0 - smoothstep( 0.3 * tv - fx, 0.3 * tv + fx, abs( tu - 0.32 ) ) );
        float yel = max( centre, hatch );
        float wht = max( max( white, teeth ), laneLine );
        float paint = clamp( max( yel, wht ), 0.0, 1.0 ) * paintWear( vec2( rs * 0.35, rx * 2.0 ) );
        // Tyre tracks: darker, smoother bands where the wheels run in each lane.
        float lc = 1.9 + near * 0.5, lo = lc + ${LANE_W.toFixed(2)};
        float tracks = exp( -pow( ax - ( lc - 0.95 ), 2.0 ) / 0.1 ) + exp( -pow( ax - ( lc + 0.95 ), 2.0 ) / 0.1 )
          + 1.3 * ( exp( -pow( ax - ( lo - 0.95 ), 2.0 ) / 0.1 ) + exp( -pow( ax - ( lo + 0.95 ), 2.0 ) / 0.1 ) );
        tracks *= 0.7 + 0.3 * surfNoise( vec2( rs * 0.08, rx ) );
        diffuseColor.rgb *= 1.0 - 0.11 * tracks;
        // Wear: an oil-stained stripe down the middle of each lane, darker patched rectangles,
        // tar-sealed cracks, and dust blown onto the edges.
        float oil = ( exp( -pow( ax - lc, 2.0 ) / 0.12 ) + 1.2 * exp( -pow( ax - lo, 2.0 ) / 0.12 ) ) * ( 0.55 + 0.45 * surfNoise( vec2( rs * 0.05, rx * 0.3 ) ) );
        float cell = floor( rs / 23.0 ), side = sign( rx + 1e-4 );
        float pr = fract( sin( cell * 12.9898 + side * 78.233 ) * 43758.5453 );
        float pu = fract( rs / 23.0 ), plen = 0.25 + 0.4 * fract( pr * 7.31 );
        float patchA = step( 0.72, pr ) * step( 0.06, ax ) * step( ax, ${EDGE_W.toFixed(2)} - 0.1 )
          * smoothstep( 0.1, 0.1 + fs / 23.0, pu ) * ( 1.0 - smoothstep( 0.1 + plen, 0.1 + plen + fs / 23.0, pu ) );
        float sn = surfNoise( vec2( rs * 0.11, rx * 0.55 ) ) + 0.5 * surfNoise( vec2( rs * 0.31, rx * 1.4 ) );
        float tw = fwidth( sn );
        float tar = ( 1.0 - smoothstep( 0.0, 0.022 + tw, abs( sn - 0.75 ) ) ) * ( 1.0 - near * 0.6 )
          * smoothstep( 0.55, 0.7, surfNoise( vec2( rs * 0.021, 3.7 ) ) ) * ( 1.0 - smoothstep( 0.02, 0.08, tw ) );
        float dust = smoothstep( edgeAt - 0.6, edgeAt + 0.9, ax );
        diffuseColor.rgb *= ( 1.0 - 0.12 * oil ) * ( 1.0 - 0.22 * patchA ) * ( 1.0 - 0.45 * tar );
        diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * vec3( 1.12, 1.06, 0.95 ), dust * 0.6 );
        // Shoulder: a lighter, older patch outside the edge line, with a rumble strip.
        float shoulder = smoothstep( edgeAt + 0.15, edgeAt + 0.3, ax );
        diffuseColor.rgb *= 1.0 + 0.07 * shoulder;
        float rumble = BAND( ax, edgeAt + 0.35, edgeAt + 0.75, fx ) * smoothstep( 0.45, 0.55, fract( rs / 0.33 ) ) * ( 1.0 - near );
        diffuseColor.rgb *= 1.0 - 0.28 * rumble;
        diffuseColor.rgb *= mix( 1.0, 0.82, smoothstep( ${(ROAD_HALF - 0.45).toFixed(2)}, ${ROAD_HALF.toFixed(2)}, ax ) );
        diffuseColor.rgb = mix( diffuseColor.rgb, wht > yel ? paintWhite : paintYellow, paint );`,
      afterRoughness: "roughnessFactor = mix( roughnessFactor, 0.6, paint ) * ( 1.0 - 0.16 * tracks ) * ( 1.0 - 0.08 * tar - 0.08 * oil - 0.06 * patchA );",
      afterNormal: "normal = normalize( mix( normal, nonPerturbedNormal, paint * 0.75 + rumble * 0.2 ) );",
    },
  })
}

/** Gravel shoulders: the same scanned texture everywhere, a little greener at the toe. */
export function shoulderMaterial() {
  return surfaceMaterial("gravel", {
    tile: 3.2, color: "#b9b2a2", roughness: 1, macro: 0.2, key: "shoulder",
    polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
  })
}

/** Which stretches of a road get a solid (no-passing) centre line: curves, crests, near towns. */
function noPassing(E, hubR) {
  const n = E.pts.length, flag = new Uint8Array(n), W = 15
  for (let i = 0; i < n; i++) {
    const a = E.pts[Math.max(0, i - W)], b = E.pts[i], c = E.pts[Math.min(n - 1, i + W)]
    const h1 = Math.atan2(b.x - a.x, b.z - a.z), h2 = Math.atan2(c.x - b.x, c.z - b.z)
    let turn = Math.abs(h2 - h1); if (turn > Math.PI) turn = Math.PI * 2 - turn
    const l1 = Math.max(1, Math.hypot(b.x - a.x, b.z - a.z)), l2 = Math.max(1, Math.hypot(c.x - b.x, c.z - b.z))
    const crest = (b.y - a.y) / l1 - (c.y - b.y) / l2
    const town = Math.min(E.cum[i], E.len - E.cum[i]) < hubR + 160
    flag[i] = turn > 0.2 || crest > 0.035 || town ? 1 : 0
  }
  const out = new Uint8Array(n)
  for (let i = 0; i < n; i++) if (flag[i]) for (let k = Math.max(0, i - 8); k <= Math.min(n - 1, i + 8); k++) out[k] = 1
  return out
}

/** The asphalt strip of one road, with its lane attribute. */
export function roadRibbon(E, s0, s1, half, lift, hubR) {
  const solid = noPassing(E, hubR)
  const P = [], L = [], I = []
  let k = 0
  for (let i = 0; i < E.pts.length; i++) {
    if (E.cum[i] < s0 || E.cum[i] > s1) continue
    const p = E.pts[i], q = E.pts[Math.min(i + 1, E.pts.length - 1)], o = E.pts[Math.max(i - 1, 0)]
    const tx = q.x - o.x, tz = q.z - o.z, tl = Math.hypot(tx, tz), nx = tz / tl, nz = -tx / tl
    const s = E.cum[i], hub = s < E.len / 2 ? s : -(E.len - s)
    for (const side of [1, 0, -1]) {
      P.push(p.x + nx * half * side, p.y + lift, p.z + nz * half * side)
      L.push(half * side, s, solid[i], hub)
    }
    if (k > 0) { const a = (k - 1) * 3; I.push(a, a + 3, a + 1, a + 1, a + 3, a + 4, a + 1, a + 4, a + 2, a + 2, a + 4, a + 5) }
    k++
  }
  return finish(P, I, { lane: [L, 4] })
}

/** Gravel shoulders on a low embankment down to the ground on both sides. */
export function shoulderRibbon(E, s0, s1, half, lift, toe = 2.2, drop = 0.75) {
  const P = [], I = []
  let k = 0
  for (let i = 0; i < E.pts.length; i++) {
    if (E.cum[i] < s0 || E.cum[i] > s1) continue
    const p = E.pts[i], q = E.pts[Math.min(i + 1, E.pts.length - 1)], o = E.pts[Math.max(i - 1, 0)]
    const tx = q.x - o.x, tz = q.z - o.z, tl = Math.hypot(tx, tz), nx = tz / tl, nz = -tx / tl
    for (const [off, dy] of [[half + toe, -drop], [half, 0], [-half, 0], [-half - toe, -drop]]) P.push(p.x + nx * off, p.y + lift + dy, p.z + nz * off)
    if (k > 0) {
      const a = (k - 1) * 4
      for (let c = 0; c < 3; c++) I.push(a + c, a + c + 4, a + c + 1, a + c + 1, a + c + 4, a + c + 5)
    }
    k++
  }
  return finish(P, I)
}

function finish(P, I, attrs = {}) {
  const g = new THREE.BufferGeometry()
  g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3))
  for (const [name, [arr, size]] of Object.entries(attrs)) g.setAttribute(name, new THREE.Float32BufferAttribute(arr, size))
  g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array((P.length / 3) * 2), 2))
  g.setIndex(I)
  g.computeVertexNormals()
  // Normals must point up.
  if (g.attributes.normal.getY(0) < 0) { g.index.array.reverse(); g.computeVertexNormals() }
  return g
}

// --- Guardrails -------------------------------------------------------------------------------

/** Steel W-beam guardrail along every stretch where the ground falls away or water is close. */
export function guardrails(EDGES, groundAt, water, hubR, offset = ROAD_HALF + 1.5, lift = 0.24, skip = null) {
  const runs = []
  EDGES.forEach((E, e) => {
    const n = E.pts.length
    for (const side of [1, -1]) {
      const need = new Uint8Array(n)
      for (let i = 0; i < n; i++) {
        const s = E.cum[i]
        if (s < hubR + 70 || E.len - s < hubR + 70) continue
        if (skip && skip(e, side, s)) continue
        const p = E.pts[i], q = E.pts[Math.min(i + 1, n - 1)], o = E.pts[Math.max(i - 1, 0)]
        const tx = q.x - o.x, tz = q.z - o.z, tl = Math.hypot(tx, tz), nx = (tz / tl) * side, nz = (-tx / tl) * side
        let low = 0, wet = false
        for (const d of [offset + 2.5, offset + 6.5, offset + 12.5]) {
          const g = groundAt(p.x + nx * d, p.z + nz * d)
          low = Math.max(low, p.y - g - d * 0.12)
          if (g < water + 0.5) wet = true
        }
        need[i] = low > 2.2 || wet ? 1 : 0
      }
      // Grow each stretch so rails start before the drop, and skip very short ones.
      const grow = new Uint8Array(n)
      for (let i = 0; i < n; i++) if (need[i]) for (let k = Math.max(0, i - 6); k <= Math.min(n - 1, i + 6); k++) grow[k] = 1
      let start = -1
      for (let i = 0; i <= n; i++) {
        if (i < n && grow[i]) { if (start < 0) start = i; continue }
        if (start >= 0 && i - start >= 8) runs.push({ E, side, a: start, b: i - 1 })
        start = -1
      }
    }
  })

  // The beam: a W profile (metres out from the post line, metres up), swept along each run.
  const PROF = [[0.0, 0.5], [0.09, 0.56], [0.06, 0.63], [0.1, 0.71], [0.0, 0.81]]
  const P = [], I = [], posts = []
  let base = 0
  for (const { E, side, a, b } of runs) {
    for (let i = a; i <= b; i++) {
      const p = E.pts[i], q = E.pts[Math.min(i + 1, E.pts.length - 1)], o = E.pts[Math.max(i - 1, 0)]
      const tx = q.x - o.x, tz = q.z - o.z, tl = Math.hypot(tx, tz), nx = (tz / tl) * side, nz = (-tx / tl) * side
      // Ends turn down into the ground.
      const end = Math.min(i - a, b - i), dip = end < 2 ? (2 - end) * 0.32 : 0
      for (const [out, up] of PROF) P.push(p.x + nx * (offset - out), p.y + lift + up - dip, p.z + nz * (offset - out))
      if (i > a) {
        const r0 = base + (i - a - 1) * PROF.length, r1 = r0 + PROF.length
        for (let c = 0; c < PROF.length - 1; c++) I.push(r0 + c, r1 + c, r0 + c + 1, r0 + c + 1, r1 + c, r1 + c + 1)
      }
    }
    base += (b - a + 1) * PROF.length
    // Posts every ~1.9 m (each road point is ~4 m apart, so two per step).
    for (let i = a; i < b; i++) for (const f of [0, 0.5]) {
      const p = E.pts[i], q = E.pts[i + 1]
      const x = p.x + (q.x - p.x) * f, z = p.z + (q.z - p.z) * f, y = p.y + (q.y - p.y) * f
      const tx = q.x - p.x, tz = q.z - p.z, tl = Math.hypot(tx, tz), nx = (tz / tl) * side, nz = (-tx / tl) * side
      posts.push([x + nx * (offset + 0.12), y, z + nz * (offset + 0.12), Math.atan2(tx, tz)])
    }
  }
  const group = new THREE.Group()
  if (!runs.length) return group
  const steel = new THREE.MeshStandardMaterial({ color: "#b9bfc4", metalness: 0.85, roughness: 0.42, side: THREE.DoubleSide })
  addGrime(steel, { amount: 0.7, tint: "#5a4c3a", rust: 0.22 })
  const beamGeo = new THREE.BufferGeometry()
  beamGeo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3))
  beamGeo.setIndex(I)
  beamGeo.computeVertexNormals()
  const beam = new THREE.Mesh(beamGeo, steel)
  beam.castShadow = beam.receiveShadow = true
  const postMat = new THREE.MeshStandardMaterial({ color: "#8d9398", metalness: 0.7, roughness: 0.55 })
  addGrime(postMat, { amount: 0.9, tint: "#4a3e2e", rust: 0.3 })
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1.4, 0.15).translate(0, lift + 0.1, 0), postMat, posts.length)
  const m = new THREE.Matrix4(), qq = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), v = new THREE.Vector3()
  posts.forEach(([x, y, z, h], i) => { qq.setFromAxisAngle(up, h); pm.setMatrixAt(i, m.compose(v.set(x, y, z), qq, one)) })
  pm.castShadow = true
  group.add(beam, pm)
  group.userData.metres = runs.reduce((s, r) => s + (r.E.cum[r.b] - r.E.cum[r.a]), 0)
  return group
}

// --- Roundabouts ----------------------------------------------------------------------------

/**
 * One town's roundabout, drawn on a single disc: grass island, a paved truck apron, the
 * circulating lane, curbs and a sidewalk, grass verges, and openings for each road and
 * driveway. mouths: [{ x, z, tx, tz, half, road }] in world space, t pointing out of town.
 */
export function roundabout(t, mouths, radius, signTexture) {
  const group = new THREE.Group()
  const y0 = t.y + 0.32
  const M = mouths.slice(0, 6)
  const mouthP = Array.from({ length: 6 }, (_, i) => (M[i] ? new THREE.Vector4(M[i].x - t.x, M[i].z - t.z, M[i].tx, M[i].tz) : new THREE.Vector4(0, 0, 1, 0)))
  const mouthW = Array.from({ length: 6 }, (_, i) => (M[i] ? new THREE.Vector2(M[i].half, M[i].road ? 1 : 0) : new THREE.Vector2(-1, 0)))
  const disc = new THREE.Mesh(new THREE.CircleGeometry(radius, 128, 0).rotateX(-Math.PI / 2), discMaterial(t, mouthP, mouthW))
  disc.position.set(t.x, y0, t.z)
  disc.receiveShadow = true
  group.add(disc)

  // Curbs: around the island, a low mountable one at the apron, and the outer one with gaps.
  const concrete = surfaceMaterial("concrete", { tile: 2.5, color: "#c9c5bc", roughness: 1, macro: 0.1, key: "curb", side: THREE.DoubleSide })
  const lathe = (pts, a0 = 0, a1 = Math.PI * 2, seg = 96) => new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h)), seg, a0, a1 - a0)
  const add = (geo, mat) => { const m = new THREE.Mesh(geo, mat); m.position.set(t.x, y0, t.z); m.castShadow = m.receiveShadow = true; group.add(m); return m }
  add(lathe([[APRON_IN + 0.25, -0.05], [APRON_IN + 0.25, 0.22], [APRON_IN + 0.05, 0.3], [APRON_IN - 0.3, 0.3]]), concrete)
  add(lathe([[RING_IN + 0.2, -0.02], [RING_IN + 0.05, 0.07], [RING_IN - 0.25, 0.08], [RING_IN - 0.4, 0.06]]), concrete)
  // Island mound.
  const grass = surfaceMaterial("grass", { tile: 3, color: new THREE.Color().setRGB(0.6, 0.82, 0.6, THREE.LinearSRGBColorSpace), roughness: 1, macro: 0.22, key: "island", side: THREE.DoubleSide })
  add(lathe([[APRON_IN - 0.3, 0.28], [APRON_IN - 2, 0.55], [8, 0.95], [4, 1.15], [0.01, 1.2]], 0, Math.PI * 2, 64), grass)
  // Outer curb, broken where roads and driveways leave.
  const gapAt = (a) => {
    const x = Math.cos(a) * RING_OUT, z = Math.sin(a) * RING_OUT
    return M.some((m) => {
      const dx = x - (m.x - t.x), dz = z - (m.z - t.z)
      if (dx * m.tx + dz * m.tz < -20 || x * m.tx + z * m.tz < 0) return false
      return Math.abs(dx * m.tz - dz * m.tx) < m.half + 5.6
    })
  }
  const STEPS = 360
  let runStart = null
  for (let k = 0; k <= STEPS; k++) {
    const a = (k / STEPS) * Math.PI * 2, open = k < STEPS && !gapAt(a)
    if (open && runStart === null) runStart = a
    if ((!open || k === STEPS) && runStart !== null) {
      if (a - runStart > 0.02) add(lathe([[RING_OUT - 0.02, -0.05], [RING_OUT - 0.02, 0.13], [RING_OUT + 0.06, 0.16], [RING_OUT + 0.3, 0.16], [RING_OUT + 0.3, 0.0]], -a + Math.PI / 2, -runStart + Math.PI / 2, Math.max(2, Math.round((a - runStart) * 40))), concrete)
      runStart = null
    }
  }

  // A few boulders on the island.
  const rock = surfaceMaterial("rock", { tile: 2, color: "#a7a49f", roughness: 1, macro: 0.15, key: "boulder" })
  const r = mulberry(Math.round(t.x * 7 + t.z * 13))
  for (let i = 0; i < 7; i++) {
    const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), y = p.getY(k), z = p.getZ(k), f = 1 + 0.18 * Math.sin(x * 3.1 + i) * Math.cos(z * 2.7 - i) + 0.1 * Math.sin(y * 5.3 + i * 2)
      p.setXYZ(k, x * f, y * f * 0.62, z * f)
    }
    g.computeVertexNormals()
    const a = (i / 7) * Math.PI * 2 + r() * 0.5, rr = 6.5 + r() * 4.5, s = 0.5 + r() * 0.8
    const m = new THREE.Mesh(g, rock)
    m.scale.setScalar(s); m.rotation.y = r() * 6
    m.position.set(t.x + Math.cos(a) * rr, y0 + 0.75 - (rr - 6.5) * 0.1, t.z + Math.sin(a) * rr)
    m.castShadow = m.receiveShadow = true
    group.add(m)
  }

  // Signs: a chevron board on the island facing each road coming in, a yield sign at each entry.
  const metal = new THREE.MeshStandardMaterial({ color: "#7b8085", metalness: 0.7, roughness: 0.45 })
  const chevron = new THREE.MeshStandardMaterial({ map: chevronTexture(), roughness: 0.5, emissive: "#fff", emissiveIntensity: 0 })
  const yieldMat = new THREE.MeshStandardMaterial({ map: yieldTexture(), roughness: 0.5, transparent: true, alphaTest: 0.5, emissive: "#fff", emissiveIntensity: 0 })
  const solids = []
  for (const m of M.filter((m) => m.road)) {
    const a = Math.atan2(m.z - t.z, m.x - t.x)
    const sx = t.x + Math.cos(a) * (APRON_IN - 1.2), sz = t.z + Math.sin(a) * (APRON_IN - 1.2)
    const board = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.9), chevron)
    board.position.set(sx, y0 + 1.75, sz); board.rotation.y = Math.atan2(m.tx, m.tz)
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 8), metal)
    post.position.set(sx - m.tx * 0.05, y0 + 0.9, sz - m.tz * 0.05)
    group.add(board, post)
    // Yield sign on the right of the lane coming in (right-hand traffic).
    const rx = m.x + m.tx * 3 - m.tz * (m.half + 1.4) * -1, rz = m.z + m.tz * 3 + m.tx * (m.half + 1.4) * -1
    const ys = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.05), yieldMat)
    ys.position.set(rx, y0 + 2.3, rz); ys.rotation.y = Math.atan2(m.tx, m.tz)
    const yp = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.4, 8), metal)
    yp.position.set(rx - m.tx * 0.04, y0 + 1.2, rz - m.tz * 0.04)
    group.add(ys, yp)
    solids.push({ x: rx, z: rz, r: 0.2 })
  }
  group.traverse((o) => { if (o.isMesh && o !== disc) o.castShadow = true })
  return { group, solids, glow: [[chevron, 0.25], [yieldMat, 0.25]] }
}

function discMaterial(t, mouthP, mouthW) {
  const concreteMaps = { diff: tex("concrete_diff"), nor: tex("concrete_nor", false) }
  const grassMaps = { diff: tex("grass_diff"), nor: tex("grass_nor", false) }
  const m = surfaceMaterial("asphalt", {
    tile: 5, color: "#9a9a9a", roughness: 1, normalScale: 0.9, macro: 0.16, key: "roundabout",
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    hooks: {
      fragmentPars: `uniform vec2 uHub; uniform vec4 uMouthP[6]; uniform vec2 uMouthW[6];
        uniform sampler2D uConcD, uConcN, uGrassD, uGrassN;\n` + PAINT,
      fragment: /* glsl */ `
        vec2 q = vSurfXZ - uHub;
        float r = length( q ), fr = max( fwidth( r ), 0.003 );
        // Nearest opening (road or driveway) on this side of town.
        float lat = 1e4, mw = 0.0, isRoad = 0.0;
        for ( int i = 0; i < 6; i++ ) {
          if ( uMouthW[i].x < 0.0 ) continue;
          vec2 d = q - uMouthP[i].xy, tt = uMouthP[i].zw;
          if ( dot( q, tt ) < 0.0 ) continue;
          float l = abs( d.x * tt.y - d.y * tt.x ) - uMouthW[i].x;
          if ( l < lat ) { lat = l; mw = uMouthW[i].x; isRoad = uMouthW[i].y; }
        }
        float flare = 5.5 * pow( 1.0 - clamp( ( r - ${RING_OUT.toFixed(1)} ) / 7.5, 0.0, 1.0 ), 2.0 );
        float mouth = r > ${RING_OUT.toFixed(1)} - 0.4 ? 1.0 - smoothstep( flare - 0.05, flare + 0.05, lat ) : 0.0;
        if ( isRoad > 0.5 && lat < 0.0 && r > 30.6 ) discard;      // the road itself shows here
        // Surface kinds.
        float ring = smoothstep( ${RING_IN.toFixed(2)} - fr, ${RING_IN.toFixed(2)} + fr, r ) * ( 1.0 - smoothstep( ${RING_OUT.toFixed(1)} - fr, ${RING_OUT.toFixed(1)} + fr, r ) );
        float asphalt = max( ring, mouth );
        float apron = smoothstep( ${APRON_IN.toFixed(2)} - fr, ${APRON_IN.toFixed(2)} + fr, r ) * ( 1.0 - smoothstep( ${RING_IN.toFixed(2)} - fr, ${RING_IN.toFixed(2)} + fr, r ) );
        float walk = ( 1.0 - asphalt ) * smoothstep( ${RING_OUT.toFixed(1)} - fr, ${RING_OUT.toFixed(1)} + fr, r ) * ( 1.0 - smoothstep( ${WALK.toFixed(1)} - fr, ${WALK.toFixed(1)} + fr, r ) );
        float grassK = clamp( 1.0 - asphalt - apron - walk, 0.0, 1.0 );
        vec2 uv = vSurfUV;
        // Apron: stamped red-brown pavers in rings.
        float ang = atan( q.y, q.x ) * r;
        float rowJ = BAND( fract( ( r - ${APRON_IN.toFixed(2)} ) / 0.6 ), -0.1, 0.06, fr / 0.6 );
        float colJ = BAND( fract( ( ang / 1.2 ) + 0.5 * floor( ( r - ${APRON_IN.toFixed(2)} ) / 0.6 ) ), -0.1, 0.04, fr / 1.2 );
        vec3 pav = surfTex( uConcD, uv * 2.0 ).rgb * vec3( 0.78, 0.5, 0.4 ) * ( 1.0 - 0.45 * max( rowJ, colJ ) );
        // Sidewalk: brushed concrete slabs.
        float slab = BAND( fract( ang / 1.5 ), -0.05, 0.012, fr / 1.5 );
        vec3 walkC = surfTex( uConcD, uv * 2.0 ).rgb * vec3( 0.86, 0.85, 0.82 ) * ( 1.0 - 0.4 * slab );
        // Verge grass, toned like the valley's own grass around it (see terrainMaterial).
        vec3 grassC = surfTex( uGrassD, uv * 1.25 ).rgb * vec3( 0.56, 0.78, 0.59 );
        // Paint on the circulating lane: outer edge line, broken at every opening.
        float edge = BAND( r, ${RING_OUT.toFixed(1)} - 0.62, ${RING_OUT.toFixed(1)} - 0.47, fr ) * step( 5.7, lat );
        float inner = BAND( r, ${RING_IN.toFixed(2)} + 0.25, ${RING_IN.toFixed(2)} + 0.4, fr );
        float midLine = BAND( r, 23.7, 23.85, fr ) * BAND( fract( ang / 9.0 ), 0.0, 0.33, fr / 9.0 );
        float paint = max( max( edge, inner ), midLine ) * ring * paintWear( vec2( ang * 0.35, r * 2.0 ) );
        float tracks = exp( -pow( r - 22.5, 2.0 ) / 0.5 ) + exp( -pow( r - 24.4, 2.0 ) / 0.5 );
        diffuseColor.rgb *= 1.0 - 0.1 * tracks * ring;
        diffuseColor.rgb = mix( diffuseColor.rgb, paintWhite, paint );
        diffuseColor.rgb = diffuseColor.rgb * asphalt + pav * apron + walkC * walk + grassC * grassK;`,
      afterRoughness: "roughnessFactor = mix( roughnessFactor, 0.6, paint ) * ( 1.0 - 0.14 * tracks * ring ); roughnessFactor = mix( roughnessFactor, 0.85, apron + walk ); roughnessFactor = mix( roughnessFactor, 1.0, grassK );",
      afterNormal: `{
        vec3 nc = surfNor( uConcN, uv * 2.0 ); nc.xy *= 0.8;
        vec3 ng = surfNor( uGrassN, uv * 1.25 );
        normal = normalize( mix( normal, normalize( tbn * nc ), apron + walk ) );
        normal = normalize( mix( normal, normalize( tbn * ng ), grassK ) );
        normal = normalize( mix( normal, nonPerturbedNormal, paint * 0.75 ) );
      }`,
    },
  })
  const base = m.onBeforeCompile
  m.onBeforeCompile = (sh, r) => {
    base(sh, r)
    Object.assign(sh.uniforms, {
      uHub: { value: new THREE.Vector2(t.x, t.z) }, uMouthP: { value: mouthP }, uMouthW: { value: mouthW },
      uConcD: { value: concreteMaps.diff }, uConcN: { value: concreteMaps.nor }, uGrassD: { value: grassMaps.diff }, uGrassN: { value: grassMaps.nor },
    })
  }
  // Each town has its own openings, so each disc keeps its uniforms (same program, own values).
  return m
}

function chevronTexture() {
  const c = document.createElement("canvas"); c.width = 512; c.height = 192
  const g = c.getContext("2d")
  g.fillStyle = "#f4f4ef"; g.fillRect(0, 0, 512, 192)
  g.fillStyle = "#151515"
  for (const x of [70, 220, 370]) {
    g.beginPath(); g.moveTo(x, 20); g.lineTo(x + 60, 20); g.lineTo(x + 130, 96); g.lineTo(x + 60, 172); g.lineTo(x, 172); g.lineTo(x + 70, 96); g.closePath(); g.fill()
  }
  g.lineWidth = 8; g.strokeStyle = "#151515"; g.strokeRect(4, 4, 504, 184)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  return t
}

function yieldTexture() {
  const c = document.createElement("canvas"); c.width = 256; c.height = 224
  const g = c.getContext("2d")
  const tri = (inset) => { g.beginPath(); g.moveTo(8 + inset * 1.73, 8 + inset); g.lineTo(248 - inset * 1.73, 8 + inset); g.lineTo(128, 216 - inset * 2); g.closePath() }
  g.fillStyle = "#c8102e"; tri(0); g.fill()
  g.fillStyle = "#f6f6f2"; tri(26); g.fill()
  g.fillStyle = "#c8102e"; g.font = "bold 40px 'Helvetica Neue', Arial"; g.textAlign = "center"; g.fillText("YIELD", 128, 92)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8
  return t
}

function mulberry(seed) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let x = Math.imul(seed ^ (seed >>> 15), 1 | seed); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296 }
}
