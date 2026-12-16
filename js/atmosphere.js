// Air and sky: height fog with a glow toward the sun, a drifting cloud layer, and a reader
// for the sky's own horizon colour so the fog always melts into the sky behind it.
import * as THREE from "three"

// --- Height fog -------------------------------------------------------------------------------
// Replaces three's distance fog in every built-in material. The fog is thickest in the
// valleys and thins with height, so ridges stand out against the haze. Toward the sun it takes
// the sky's bright colour there, away from the sun the sky's colour on the other side.
// The values are plain objects shared by reference, so one update reaches every material.
export const fogParams = { x: 0.0004, y: 0.0035, z: 0, w: 0.97 } // density at base, falloff per metre, base height, max
export const fogSunDir = { x: 0, y: 1, z: 0 }
export const fogSunColor = { r: 1, g: 1, b: 1 }

for (const lib of Object.values(THREE.ShaderLib)) {
  if (lib.uniforms && lib.uniforms.fogColor) {
    lib.uniforms.fogParams = { value: fogParams }
    lib.uniforms.fogSunDir = { value: fogSunDir }
    lib.uniforms.fogSunColor = { value: fogSunColor }
  }
}
/** Adds the height fog uniforms to a ShaderMaterial's uniforms. */
export const fogUniforms = () => ({ fogParams: { value: fogParams }, fogSunDir: { value: fogSunDir }, fogSunColor: { value: fogSunColor } })

THREE.ShaderChunk.fog_pars_vertex = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  varying vec3 vFogRay;
#endif`
THREE.ShaderChunk.fog_vertex = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = - mvPosition.z;
  vFogRay = transpose( mat3( viewMatrix ) ) * mvPosition.xyz;
#endif`
THREE.ShaderChunk.fog_pars_fragment = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  uniform vec4 fogParams;
  uniform vec3 fogSunDir;
  uniform vec3 fogSunColor;
  varying float vFogDepth;
  varying vec3 vFogRay;
#endif`
THREE.ShaderChunk.fog_fragment = /* glsl */ `
#ifdef USE_FOG
  {
    float fd = length( vFogRay );
    vec3 fdir = vFogRay / max( fd, 1e-4 );
    float fk = fogParams.y * fdir.y * fd;
    float od = fogParams.x * exp( - fogParams.y * ( cameraPosition.y - fogParams.z ) ) * fd * ( abs( fk ) > 1e-4 ? ( 1.0 - exp( - fk ) ) / fk : 1.0 );
    float ff = min( 1.0 - exp( - od ), fogParams.w );
    vec3 fc = mix( fogColor, fogSunColor, pow( max( dot( fdir, fogSunDir ), 0.0 ), 6.0 ) );
    gl_FragColor.rgb = mix( gl_FragColor.rgb, fc, ff );
  }
#endif`

// --- Clouds ------------------------------------------------------------------------------------
// A dome around the camera. Each pixel looks up through a cloud deck that drifts with the wind,
// is lit by the sun from the side it faces, and darkens with the sky at dusk and night.
export function createClouds() {
  const uniforms = {
    time: { value: 0 }, coverage: { value: 0.46 }, wind: { value: new THREE.Vector2(0.006, 0.0025) },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color(1, 1, 1) },
    ambient: { value: new THREE.Color(0.6, 0.65, 0.7) }, horizon: { value: new THREE.Color(0.7, 0.75, 0.8) },
  }
  const mat = new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.BackSide, fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
      }`,
    fragmentShader: /* glsl */ `
      uniform float time, coverage;
      uniform vec2 wind;
      uniform vec3 sunDir, sunColor, ambient, horizon;
      varying vec3 vDir;
      float hash( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }
      float noise( vec2 p ) {
        vec2 i = floor( p ), f = fract( p ), u = f * f * ( 3.0 - 2.0 * f );
        return mix( mix( hash( i ), hash( i + vec2( 1, 0 ) ), u.x ), mix( hash( i + vec2( 0, 1 ) ), hash( i + vec2( 1, 1 ) ), u.x ), u.y );
      }
      float fbm( vec2 p ) {
        float s = 0.0, a = 0.5;
        for ( int i = 0; i < 6; i++ ) { s += a * noise( p ); p = mat2( 1.6, 1.2, -1.2, 1.6 ) * p; a *= 0.5; }
        return s;
      }
      void main() {
        vec3 d = normalize( vDir );
        if ( d.y <= 0.0 ) discard;
        vec2 p = d.xz / ( d.y + 0.08 ) * 1.4 + wind * time;
        float n = fbm( p );
        float dens = smoothstep( 1.0 - coverage, 1.0 - coverage + 0.3, n );
        if ( dens < 0.003 ) discard;
        // Light: how much cloud lies between this point and the sun.
        float toward = fbm( p + normalize( sunDir.xz + 1e-4 ) * 0.09 );
        float lit = clamp( 0.62 + ( n - toward ) * 4.0, 0.0, 1.0 );
        float silver = pow( max( dot( d, sunDir ), 0.0 ), 10.0 ) * ( 1.0 - dens ) * 2.0;
        vec3 col = ambient * ( 0.75 + 0.25 * d.y ) * mix( 1.0, 0.72, dens ) + sunColor * ( lit * 0.85 + silver );
        // Distant clouds sink into the haze along the horizon.
        col = mix( horizon, col, smoothstep( 0.0, 0.3, d.y ) * 0.75 + 0.25 );
        gl_FragColor = vec4( col, dens * smoothstep( 0.0, 0.1, d.y ) * 0.95 );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const dome = new THREE.Mesh(new THREE.SphereGeometry(4500, 48, 24, 0, Math.PI * 2, 0, Math.PI / 2), mat)
  dome.renderOrder = -1
  dome.frustumCulled = false
  return { dome, uniforms }
}

// --- Horizon colour ------------------------------------------------------------------------------
// Renders the sky (only) into a tiny HDR target, toward the sun and away from it, just above
// the horizon. Those are the colours the far fog has to match.
export function createHorizonSampler(renderer, skyScene) {
  const W = 16, H = 6
  const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType })
  const cam = new THREE.PerspectiveCamera(70, W / H, 0.1, 1000)
  const buf = new Uint16Array(W * H * 4), out = [new THREE.Color(), new THREE.Color()]
  function read(target, az) {
    cam.position.set(0, 0, 0)
    cam.lookAt(Math.cos(az), 0.07, Math.sin(az))
    const prev = renderer.getRenderTarget()
    renderer.setRenderTarget(rt)
    renderer.render(skyScene, cam)
    renderer.readRenderTargetPixels(rt, 0, 0, W, H, buf)
    renderer.setRenderTarget(prev)
    let r = 0, g = 0, b = 0
    // Only the bottom rows (closest to the horizon); clamp so the sun disc can't dominate.
    for (let y = 0; y < 3; y++) for (let x = 0; x < W; x++) {
      const k = (y * W + x) * 4, f = THREE.DataUtils.fromHalfFloat
      r += Math.min(f(buf[k]), 4); g += Math.min(f(buf[k + 1]), 4); b += Math.min(f(buf[k + 2]), 4)
    }
    const n = W * 3
    return target.setRGB(r / n, g / n, b / n)
  }
  return {
    /** Returns [toward the sun, away from the sun] in linear colour. */
    sample(sunDir) {
      const az = Math.atan2(sunDir.z, sunDir.x)
      read(out[0], az); read(out[1], az + Math.PI)
      return out
    },
  }
}

// --- Water ripples -----------------------------------------------------------------------------
// A tiling normal map made of many small waves, so no image file is needed.
export function makeWaterNormals(size = 256, seed = 7) {
  let s = seed
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
  const waves = []
  for (let i = 0; i < 28; i++) {
    let fx = 0, fy = 0
    while (fx === 0 && fy === 0) { fx = Math.round((rnd() - 0.5) * 18); fy = Math.round((rnd() - 0.5) * 18) }
    const f = Math.hypot(fx, fy)
    waves.push([fx, fy, 1 / Math.pow(f, 1.25), rnd() * Math.PI * 2])
  }
  const data = new Uint8Array(size * size * 4), TAU = Math.PI * 2
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let dx = 0, dy = 0
    for (const [fx, fy, a, ph] of waves) {
      const c = Math.cos(TAU * (fx * x + fy * y) / size + ph) * a * TAU / size
      dx += c * fx; dy += c * fy
    }
    const k = 22, nx = -dx * k, ny = -dy * k, l = Math.hypot(nx, ny, 1), i = (y * size + x) * 4
    data[i] = (nx / l * 0.5 + 0.5) * 255; data[i + 1] = (ny / l * 0.5 + 0.5) * 255; data[i + 2] = (1 / l * 0.5 + 0.5) * 255; data[i + 3] = 255
  }
  const tex = new THREE.DataTexture(data, size, size)
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearMipmapLinearFilter
  tex.generateMipmaps = true
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}
