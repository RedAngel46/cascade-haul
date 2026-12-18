// Truck materials: one library of physically based finishes shared by every truck, plus per-model
// overrides. Fine surface detail (orange peel, plastic grain, brushed lines, fabric weave, tread,
// grime and stone chips) is generated in the shader from the mesh's own coordinates in metres, so it
// needs no texture layout from the downloaded models and can't stretch or seam on curved panels.
// Baked ambient occlusion comes from a mesh's vertex colours (COLOR_0) when the model has them.
//
// Debug: setMaterialDebug(n) shows one channel on every truck material:
//   0 lit, 1 albedo, 2 roughness, 3 metalness, 4 normals, 5 ambient occlusion.
import * as THREE from "three"

/**
 * TruckMaterialSpec: role → physical parameters. `detail` picks the shader pattern:
 *   peel (paint), brushed (metal trim), grain (plastics), leather, fabric, tread (rubber), dust (glass), none.
 * scale: pattern frequency per metre. bump: normal strength. roughVar: roughness variation.
 * wear: grime and chips toward the bottom of the truck (0..1). Ranges follow measured values:
 * clear coat roughness 0.03-0.1, brushed aluminium 0.25-0.45, ABS 0.5-0.7, rubber 0.85-0.95.
 */
export const TRUCK_MATERIAL_LIBRARY = {
  paint:     { color: "#c4c9cf", metalness: 0.15, roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.08, detail: "peel", scale: 160, bump: 0.08, roughVar: 0.15, wear: 1 },
  accent:    { color: "#5a2a9a", metalness: 0.3, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.05, detail: "peel", scale: 160, bump: 0.03, roughVar: 0.12, wear: 0.8 },
  chrome:    { color: "#eef1f4", metalness: 1, roughness: 0.06, detail: "peel", scale: 90, bump: 0.03, roughVar: 0.3, wear: 0.3 },
  brushed:   { color: "#c8ccd0", metalness: 1, roughness: 0.32, detail: "brushed", scale: 500, bump: 0.15, roughVar: 0.5, wear: 0.4 },
  rim:       { color: "#dfe3e6", metalness: 1, roughness: 0.17, clearcoat: 0.6, clearcoatRoughness: 0.1, detail: "brushed", scale: 300, bump: 0.05, roughVar: 0.35, wear: 0.6 },
  dark:      { color: "#141619", metalness: 0.05, roughness: 0.55, clearcoat: 0.2, clearcoatRoughness: 0.4, detail: "grain", scale: 180, bump: 0.06, roughVar: 0.2, wear: 0.8 },
  rubber:    { color: "#18191a", metalness: 0, roughness: 0.92, detail: "tread", scale: 120, bump: 0.35, roughVar: 0.06, wear: 1 },
  glass:     { color: "#0d171c", metalness: 0, roughness: 0.03, transparent: true, opacity: 0.58, side: THREE.DoubleSide, detail: "dust", scale: 40, bump: 0, roughVar: 0.6, wear: 0 },
  // The windshield seen from the driver's seat: a light tint, a little dust, a faint reflection.
  glassInside: { color: "#9fb4bd", metalness: 0, roughness: 0.05, transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide, envMapIntensity: 0.12, detail: "dust", scale: 25, bump: 0, roughVar: 0.8, wear: 0 },
  // Interior.
  dashTop:   { color: "#2a2b2d", metalness: 0, roughness: 0.88, detail: "grain", scale: 380, bump: 0.35, roughVar: 0.08, wear: 0 },  // anti-glare
  plastic:   { color: "#3b3c3e", metalness: 0, roughness: 0.62, detail: "grain", scale: 320, bump: 0.3, roughVar: 0.15, wear: 0 },   // grained ABS
  softTouch: { color: "#4a4744", metalness: 0, roughness: 0.75, detail: "grain", scale: 220, bump: 0.2, roughVar: 0.1, wear: 0 },
  trimDark:  { color: "#1c1d1f", metalness: 0.1, roughness: 0.5, detail: "grain", scale: 320, bump: 0.25, roughVar: 0.2, wear: 0 },
  metalTrim: { color: "#9a9ea3", metalness: 1, roughness: 0.3, detail: "brushed", scale: 600, bump: 0.12, roughVar: 0.4, wear: 0 },
  leather:   { color: "#2d2723", metalness: 0, roughness: 0.58, sheen: 0.3, sheenRoughness: 0.6, sheenColor: "#6b5a4c", detail: "leather", scale: 140, bump: 0.2, roughVar: 0.25, wear: 0 },
  fabric:    { color: "#3d3833", metalness: 0, roughness: 0.95, sheen: 0.8, sheenRoughness: 0.8, sheenColor: "#8a7f74", detail: "fabric", scale: 420, bump: 0.25, roughVar: 0.05, wear: 0 },
  headliner: { color: "#8d867c", metalness: 0, roughness: 0.95, sheen: 0.5, sheenRoughness: 0.9, sheenColor: "#c7bfb3", detail: "fabric", scale: 300, bump: 0.15, roughVar: 0.05, wear: 0 },
  screen:    { color: "#05070a", metalness: 0, roughness: 0.08, emissive: "#3c6f9a", emissiveIntensity: 0.55, detail: "none", wear: 0 },
  backlight: { color: "#101113", metalness: 0, roughness: 0.4, emissive: "#ff9a3a", emissiveIntensity: 0.6, detail: "none", wear: 0 },
}

/** Interior part names → roles, for models whose cab parts are named (Neon's convention). */
export const INTERIOR_ROLES = [
  [/^(Dash(Top|Pad)?|Brow|Binnacle|DashClose|Hood)/i, "dashTop"],
  [/^(Seat|Cushion|Back|Headrest|Bolster)/i, "fabric"],
  [/^(SteeringWheel|Rim|Grip)/i, "leather"],
  [/^(Headliner|Curtain|Visor)/i, "headliner"],
  [/^(DoorCard|Armrest|Console)/i, "softTouch"],
  [/^(Screen|Display|Infotainment)/i, "screen"],
  [/^(Switch|Rocker|Backlight)/i, "backlight"],
  [/^(Knob|Pedal|Shifter|Handle|Grab|Bezel|Hub)/i, "metalTrim"],
  [/^(Pillar|Column|Stalk|Vent|Stack|Panel)/i, "trimDark"],
]
export const interiorRole = (name) => (INTERIOR_ROLES.find(([re]) => re.test(name)) || [null, "plastic"])[1]

// --- Shader patch -------------------------------------------------------------------------------

const DEBUG = { value: 0 }
/** 0 lit, 1 albedo, 2 roughness, 3 metalness, 4 normals, 5 AO. Applies to every patched material. */
export const setMaterialDebug = (n) => { DEBUG.value = n }
export const MATERIAL_DEBUG_NAMES = ["lit", "albedo", "roughness", "metalness", "normals", "ambient occlusion"]
const DETAIL_IDS = { none: 0, peel: 1, brushed: 2, grain: 3, leather: 4, fabric: 5, tread: 6, dust: 7 }

const NOISE = /* glsl */ `
varying vec3 vObjPos;
uniform int uDebug;
uniform int uDetail;
uniform float uScale, uBump, uRoughVar, uWear, uHasAO;
float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x){
  vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p){ return 0.6 * vnoise(p) + 0.3 * vnoise(p * 2.03 + 7.1) + 0.1 * vnoise(p * 4.1 + 3.3); }
// Cellular-ish pebble grain for plastics and leather.
float pebble(vec3 p){ float n = vnoise(p); return smoothstep(0.25, 0.75, n) * 0.7 + vnoise(p * 3.1) * 0.3; }
float detailHeight(vec3 p){
  if (uDetail == 1) return fbm(p * uScale);                                        // orange peel
  if (uDetail == 2) { vec3 q = p * uScale; q.x *= 0.012; return vnoise(q) * 0.7 + vnoise(q * 2.7) * 0.3; } // streaks along x
  if (uDetail == 3) return pebble(p * uScale);
  if (uDetail == 4) return pebble(p * uScale) * 0.8 + fbm(p * uScale * 0.2) * 0.2;
  if (uDetail == 5) { vec3 q = p * uScale; return 0.5 + 0.25 * sin(q.x * 6.283) * sin(q.y * 6.283) + 0.25 * sin((q.z + q.x) * 6.283) + 0.15 * vnoise(q * 0.5); }
  if (uDetail == 6) { vec3 q = p * uScale; return 0.6 * smoothstep(0.3, 0.7, abs(fract(q.y * 0.25 + q.z * 0.25) - 0.5) * 2.0) + 0.4 * vnoise(q); }
  if (uDetail == 7) return fbm(p * uScale);
  return 0.0;
}
`

/** Adds detail, wear, vertex-colour AO and the debug channel view to a material (in place). */
export function patchMaterial(mat, opts = {}) {
  if (mat.userData.truckPatched) return mat
  mat.userData.truckPatched = true
  const u = {
    uDebug: DEBUG, uDetail: { value: DETAIL_IDS[opts.detail || "none"] }, uScale: { value: opts.scale || 100 },
    uBump: { value: opts.bump || 0 }, uRootInv: opts.root || { value: new THREE.Matrix4() }, uRoughVar: { value: opts.roughVar || 0 }, uWear: { value: opts.wear || 0 }, uHasAO: { value: opts.ao ? 1 : 0 },
  }
  mat.userData.detail = u
  const prev = mat.onBeforeCompile
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r)
    Object.assign(sh.uniforms, u)
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObjPos;\nuniform mat4 uRootInv;\nattribute vec3 aoColor;\nvarying float vAO;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObjPos = (uRootInv * modelMatrix * vec4(transformed, 1.0)).xyz;\n#ifdef TRUCK_AO\nvAO = aoColor.r;\n#else\nvAO = 1.0;\n#endif")
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\n" + NOISE + "\nvarying float vAO;\nfloat tHeight; float tWear; float tChip; float tFade;")
      .replace("#include <color_fragment>", `#include <color_fragment>
        // Fade the pattern out once a cell gets smaller than ~2 pixels, so it never sparkles.
        tFade = 1.0 - smoothstep(0.1, 0.3, length(fwidth(vObjPos * uScale)));
        tHeight = mix(0.5, detailHeight(vObjPos), tFade);
        // Grime toward the bottom of the truck, chips in the grime band; both only where uWear > 0.
        float low = 1.0 - smoothstep(0.25, 1.4, vObjPos.y + (fbm(vObjPos * 3.0) - 0.5) * 0.4);
        tWear = uWear * low * smoothstep(0.35, 0.75, fbm(vObjPos * 7.0));
        tChip = uWear * low * step(0.86, vnoise(vObjPos * 140.0)) * step(0.5, vnoise(vObjPos * 9.0));
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.55 + vec3(0.07, 0.06, 0.05), tWear * 0.6);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.42, 0.4), tChip);
        if (uDetail == 6) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.29, 0.26, 0.22), (1.0 - smoothstep(0.0, 0.45, vObjPos.y)) * 0.35); // road dust
        if (uDetail == 7) { diffuseColor.rgb += vec3(0.05, 0.045, 0.04) * smoothstep(0.55, 0.9, tHeight); }
        diffuseColor.rgb *= mix(1.0, vAO, uHasAO);`)
      .replace("#include <roughnessmap_fragment>", `#include <roughnessmap_fragment>
        roughnessFactor = clamp(roughnessFactor * (1.0 + uRoughVar * (tHeight - 0.5) * 2.0) + tWear * 0.35 + tChip * 0.5, 0.02, 1.0);`)
      .replace("#include <metalnessmap_fragment>", `#include <metalnessmap_fragment>
        metalnessFactor *= 1.0 - tChip;`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>
        {
          // Bump from the procedural height (surface-gradient method), faded out with distance so
          // the fine pattern never shimmers.
          float fade = tFade;
          // Height in metres: bump × one pattern cell (1 / uScale).
          vec2 dH = vec2(dFdx(tHeight), dFdy(tHeight)) * (uBump / uScale) * fade;
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          if (abs(det) > 1e-12 && uBump > 0.0) normal = normalize(abs(det) * normal - sign(det) * (dH.x * r1 + dH.y * r2));
        }`)
      .replace("#include <dithering_fragment>", `#include <dithering_fragment>
        if (uDebug == 1) gl_FragColor = vec4(pow(diffuseColor.rgb, vec3(1.0 / 2.2)), 1.0);
        else if (uDebug == 2) gl_FragColor = vec4(vec3(roughnessFactor), 1.0);
        else if (uDebug == 3) gl_FragColor = vec4(vec3(metalnessFactor), 1.0);
        else if (uDebug == 4) gl_FragColor = vec4(normalize((vec4(normal, 0.0) * viewMatrix).xyz) * 0.5 + 0.5, 1.0);
        else if (uDebug == 5) gl_FragColor = vec4(vec3(vAO * (1.0 - tWear * 0.5)), 1.0);`)
    if (opts.ao) sh.defines = { ...sh.defines, TRUCK_AO: "" }
  }
  mat.customProgramCacheKey = () => `truck-${opts.ao ? 1 : 0}`
  mat.needsUpdate = true
  return mat
}

/** Builds a truck's set of finishes: the shared library, then the truck's own overrides. */
export function createTruckMaterials(overrides = {}, root) {
  const out = {}
  for (const [role, base] of Object.entries(TRUCK_MATERIAL_LIBRARY)) {
    const p = { ...base, ...(overrides[role] || {}) }
    const { detail, scale, bump, roughVar, wear, ...phys } = p
    const m = new THREE.MeshPhysicalMaterial({ name: role, ...phys })
    out[role] = patchMaterial(m, { detail, scale, bump, roughVar, wear, root })
  }
  return out
}

/** Same finish with baked AO from vertex colours (a separate program); cached per material. */
export function withAO(mat, geometry) {
  const c = geometry.getAttribute("color")
  if (!c) return mat
  if (!geometry.getAttribute("aoColor")) geometry.setAttribute("aoColor", c)
  if (!mat.userData.aoTwin) {
    const twin = mat.clone(); twin.userData = {}
    const d = mat.userData.detail
    patchMaterial(twin, { root: d.uRootInv, detail: Object.keys(DETAIL_IDS).find((k) => DETAIL_IDS[k] === d.uDetail.value), scale: d.uScale.value, bump: d.uBump.value, roughVar: d.uRoughVar.value, wear: d.uWear.value, ao: true })
    mat.userData.aoTwin = twin
  }
  return mat.userData.aoTwin
}
