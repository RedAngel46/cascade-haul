// Real ground materials: photo-scanned CC0 textures from Poly Haven (textures/SOURCES.md),
// laid out in world space so they line up across meshes, and sampled twice at different
// angles and scales so the repeat doesn't show.
import * as THREE from "three"

const loader = new THREE.TextureLoader()
const cache = new Map()

/** One texture from textures/, repeating, with mipmaps and anisotropic filtering. */
export function tex(name, srgb = true) {
  if (cache.has(name)) return cache.get(name)
  const t = loader.load(new URL(`../textures/${name}.webp`, import.meta.url).href)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 8
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  cache.set(name, t)
  return t
}

/** Diffuse, normal and roughness maps of one surface. */
export function surfaceMaps(name) {
  return { map: tex(`${name}_diff`), normalMap: tex(`${name}_nor`, false), roughnessMap: tex(`${name}_rough`, false) }
}

/** Value noise and the anti-tiling sampler, shared by every surface shader. */
export const SURFACE_GLSL = /* glsl */ `
  float surfHash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
  float surfNoise( vec2 p ) {
    vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
    return mix( mix( surfHash( i ), surfHash( i + vec2( 1, 0 ) ), f.x ), mix( surfHash( i + vec2( 0, 1 ) ), surfHash( i + vec2( 1, 1 ) ), f.x ), f.y );
  }
  float surfFbm( vec2 p ) { return surfNoise( p ) * 0.55 + surfNoise( p * 2.07 + 13.1 ) * 0.3 + surfNoise( p * 4.3 + 7.7 ) * 0.15; }
  // The second sample is turned 37 degrees and scaled, then the two are mixed by a slow noise.
  vec2 surfRot( vec2 p ) { return vec2( 0.799 * p.x - 0.602 * p.y, 0.602 * p.x + 0.799 * p.y ) * 0.71 + vec2( 0.37, 0.61 ); }
  vec2 surfUnrot( vec2 n ) { return vec2( 0.799 * n.x + 0.602 * n.y, -0.602 * n.x + 0.799 * n.y ); }
  float surfK;
  #ifdef SURF_SIMPLE
  vec4 surfTex( sampler2D t, vec2 uv ) { return texture2D( t, uv ); }
  vec3 surfNor( sampler2D t, vec2 uv ) { return texture2D( t, uv ).xyz * 2.0 - 1.0; }
  #else
  vec4 surfTex( sampler2D t, vec2 uv ) { return mix( texture2D( t, uv ), texture2D( t, surfRot( uv ) ), surfK ); }
  vec3 surfNor( sampler2D t, vec2 uv ) {
    vec3 a = texture2D( t, uv ).xyz * 2.0 - 1.0, b = texture2D( t, surfRot( uv ) ).xyz * 2.0 - 1.0;
    b.xy = surfUnrot( b.xy );
    return normalize( mix( a, b, surfK ) );
  }
  #endif
`

let SIMPLE = false
/** Software renderers sample each texture once (no anti-tiling), to keep frame times sane. */
export function setSurfaceQuality(simple) { SIMPLE = simple }
const defines = () => (SIMPLE ? { SURF_SIMPLE: "" } : {})

/**
 * A MeshStandardMaterial whose map, normal map and roughness map are laid out by world x/z
 * (one tile every `tile` metres), sampled without a visible repeat.
 * hooks.vertex / hooks.fragment / hooks.afterRoughness add custom code (roads use these for paint).
 */
export function surfaceMaterial(name, { tile = 4, color = "#ffffff", roughness = 1, normalScale = 1, macro = 0.18, hooks = {}, key = name, ...rest } = {}) {
  const m = new THREE.MeshStandardMaterial({ ...surfaceMaps(name), color, roughness, normalScale: new THREE.Vector2(normalScale, normalScale), ...rest })
  m.defines = defines()
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uSurfTile = { value: 1 / tile }
    sh.uniforms.uSurfMacro = { value: macro }
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", `#include <common>\nuniform float uSurfTile;\nvarying vec2 vSurfUV;\nvarying vec2 vSurfXZ;\n${hooks.vertexPars || ""}`)
      .replace("#include <uv_vertex>", `#include <uv_vertex>
        vec4 surfWP = modelMatrix * vec4( position, 1.0 );
        vSurfXZ = surfWP.xz;
        vSurfUV = surfWP.xz * uSurfTile;
        vMapUv = vSurfUV; vNormalMapUv = vSurfUV; vRoughnessMapUv = vSurfUV;
        ${hooks.vertex || ""}`)
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform float uSurfMacro;\nvarying vec2 vSurfUV;\nvarying vec2 vSurfXZ;\n${SURFACE_GLSL}\n${hooks.fragmentPars || ""}`)
      .replace("#include <map_fragment>", `
        surfK = smoothstep( 0.3, 0.7, surfNoise( vSurfUV * 0.31 ) );
        diffuseColor *= surfTex( map, vMapUv );
        diffuseColor.rgb *= 1.0 + uSurfMacro * ( surfFbm( vSurfXZ * 0.035 ) * 2.0 - 1.0 );
        ${hooks.fragment || ""}`)
      .replace("#include <roughnessmap_fragment>", `float roughnessFactor = roughness * surfTex( roughnessMap, vRoughnessMapUv ).g;\n${hooks.afterRoughness || ""}`)
      .replace("#include <normal_fragment_maps>", `{ vec3 mapN = surfNor( normalMap, vNormalMapUv ); mapN.xy *= normalScale; normal = normalize( tbn * mapN ); }\n${hooks.afterNormal || ""}`)
  }
  m.customProgramCacheKey = () => `surface-${key}`
  return m
}

/**
 * The ground everywhere else: grass, forest floor, rock and lakeshore sand blended by a
 * per-vertex splat (forest, rock, sand, snow), and pulled part of the way toward the
 * landscape's own vertex colours so the valley keeps its palette from a distance.
 */
export function terrainMaterial() {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.96, map: tex("grass_diff"), normalMap: tex("grass_nor", false) })
  m.defines = defines()
  const layers = { uForD: tex("forest_diff"), uForN: tex("forest_nor", false), uRockD: tex("rock_diff"), uRockN: tex("rock_nor", false), uSandD: tex("sand_diff"), uSandN: tex("sand_nor", false) }
  m.onBeforeCompile = (sh) => {
    for (const [k, v] of Object.entries(layers)) sh.uniforms[k] = { value: v }
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nattribute vec4 splat;\nvarying vec4 vSplat;\nvarying vec2 vSurfUV;\nvarying vec2 vSurfXZ;")
      .replace("#include <uv_vertex>", `#include <uv_vertex>
        vec4 surfWP = modelMatrix * vec4( position, 1.0 );
        vSurfXZ = surfWP.xz; vSurfUV = surfWP.xz / 4.0; vSplat = splat;
        vMapUv = vSurfUV; vNormalMapUv = vSurfUV;`)
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec4 vSplat; varying vec2 vSurfUV; varying vec2 vSurfXZ;
        uniform sampler2D uForD, uForN, uRockD, uRockN, uSandD, uSandN;
        ${SURFACE_GLSL}
        // Sharper, more natural edges between layers: the rougher layer wins where its texture is bright.
        float terrMix( float w, float detail ) { return smoothstep( 0.0, 1.0, clamp( w * 1.6 - 0.3 + ( detail - 0.5 ) * 0.8, 0.0, 1.0 ) ); }`)
      .replace("#include <map_fragment>", `
        surfK = smoothstep( 0.3, 0.7, surfNoise( vSurfUV * 0.31 ) );
        vec2 uvG = vMapUv, uvF = vMapUv * 0.85 + 0.31, uvR = vMapUv * 0.45 + 0.17, uvS = vMapUv * 0.9 + 0.53;
        vec3 target = vColor.rgb * 0.62;
        vec3 cG = surfTex( map, uvG ).rgb, cF = surfTex( uForD, uvF ).rgb, cR = surfTex( uRockD, uvR ).rgb, cS = surfTex( uSandD, uvS ).rgb;
        cG *= mix( vec3( 1.0 ), target / vec3( 0.318, 0.234, 0.1 ), 0.62 );
        cF *= mix( vec3( 1.0 ), target / vec3( 0.146, 0.102, 0.054 ), 0.35 );
        cR *= mix( vec3( 1.0 ), target / vec3( 0.233, 0.145, 0.08 ), 0.8 );
        cS *= mix( vec3( 1.0 ), target / vec3( 0.113, 0.088, 0.048 ), 0.45 );
        float wF = terrMix( vSplat.x, dot( cF, vec3( 2.0 ) ) ), wS = terrMix( vSplat.z, 0.5 ), wR = terrMix( vSplat.y, dot( cR, vec3( 1.2 ) ) ), wN = vSplat.w;
        vec3 ground = mix( mix( mix( cG, cF, wF ), cS, wS ), cR, wR );
        ground = mix( ground, target * 1.25, wN );
        ground *= 1.0 + 0.12 * ( surfFbm( vSurfXZ * 0.02 ) * 2.0 - 1.0 );
        diffuseColor.rgb *= ground;`)
      .replace("#include <color_fragment>", "")
      .replace("#include <normal_fragment_maps>", `{
        vec3 nG = surfNor( normalMap, uvG ), nF = surfNor( uForN, uvF ), nR = surfNor( uRockN, uvR ), nS = surfNor( uSandN, uvS );
        vec3 mapN = normalize( mix( mix( mix( nG, nF, wF ), nS, wS ), nR, wR ) );
        mapN.xy *= mix( 1.0, 0.3, wN );
        normal = normalize( tbn * mapN );
      }`)
  }
  m.customProgramCacheKey = () => "terrain"
  return m
}

/**
 * Weathering on top of any standard material: rain streaks running down, blotchy dirt, and
 * (with groundV) a band of road spray and splash just above the ground, measured in the map's
 * v coordinate. Inspired by the patina passes in norio/tokyo-platform; written fresh here.
 * @param {THREE.MeshStandardMaterial} m
 * @param {{ amount?: number, tint?: string, groundV?: number, bandV?: number, rust?: number }} [o]
 */
export function addGrime(m, { amount = 1, tint = "#4a3f30", groundV = -1, bandV = 0.45, rust = 0 } = {}) {
  const prev = m.onBeforeCompile
  m.onBeforeCompile = (sh, r) => {
    if (prev) prev(sh, r)
    sh.uniforms.uGrime = { value: amount }
    sh.uniforms.uGrimeTint = { value: new THREE.Color(tint) }
    sh.uniforms.uRust = { value: rust }
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vGrimeW;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvGrimeW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;")
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", `#include <common>
        varying vec3 vGrimeW;
        uniform float uGrime, uRust;
        uniform vec3 uGrimeTint;
        float gHash( vec2 p ) { p = fract( p * vec2( 233.34, 851.73 ) ); p += dot( p, p + 23.45 ); return fract( p.x * p.y ); }
        float gNoise( vec2 p ) { vec2 i = floor( p ), f = fract( p ), u = f * f * ( 3.0 - 2.0 * f );
          return mix( mix( gHash( i ), gHash( i + vec2( 1, 0 ) ), u.x ), mix( gHash( i + vec2( 0, 1 ) ), gHash( i + vec2( 1, 1 ) ), u.x ), u.y ); }`)
      .replace("#include <color_fragment>", `#include <color_fragment>
        float gAlong = vGrimeW.x * 0.83 + vGrimeW.z * 0.61;
        float gStreak = smoothstep( 0.55, 0.95, gNoise( vec2( gAlong * 3.0, vGrimeW.y * 0.35 ) ) ) * ( 0.6 + 0.4 * gNoise( vec2( gAlong * 11.0, vGrimeW.y * 2.0 ) ) );
        float gBlot = smoothstep( 0.45, 0.85, gNoise( vGrimeW.xz * 0.37 + vGrimeW.y * 0.6 ) * 0.6 + gNoise( vec2( gAlong, vGrimeW.y ) * 1.7 ) * 0.4 );
        float gBand = 0.0;
        #ifdef USE_MAP
          gBand = ${"${GV}"} >= 0.0 ? 1.0 - smoothstep( ${"${GV}"}, ${"${GV}"} + ${"${BV}"}, vMapUv.y ) : 0.0;
          gBand *= step( ${"${GV}"} - 0.02, vMapUv.y ) * ( 0.75 + 0.25 * gNoise( vec2( gAlong * 4.0, vMapUv.y * 9.0 ) ) );
        #endif
        float gDirt = clamp( ( gStreak * 0.45 + gBlot * 0.3 + gBand * 0.85 ) * uGrime, 0.0, 0.9 );
        diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * uGrimeTint * 1.6, gDirt );
        float gRust = uRust * smoothstep( 0.62, 0.8, gNoise( vec2( gAlong, vGrimeW.y ) * 6.0 ) * 0.7 + gBand * 0.5 );
        diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.32, 0.17, 0.08 ), gRust );`.replace(/\$\{GV\}/g, groundV.toFixed(3)).replace(/\$\{BV\}/g, bandV.toFixed(3)))
      .replace("#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = min( 1.0, roughnessFactor + gDirt * 0.35 + gRust * 0.4 );")
      .replace("#include <metalnessmap_fragment>", "#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - gDirt * 0.5 - gRust * 0.8;")
  }
  const key = m.customProgramCacheKey ? m.customProgramCacheKey.bind(m) : () => ""
  m.customProgramCacheKey = () => key() + `|grime${groundV}|${bandV}|${rust > 0}`
  return m
}
