// Lake and river water: reflects the valley, ripples in the wind, is clear and green over
// the shallows with a line of foam at the shore, and dark where it's deep.
// The mirror part is adapted from three.js's examples/jsm/objects/Water.js (MIT licence,
// Copyright © 2010-2024 three.js authors), which builds on Slayvin's flat mirror.
import * as THREE from "three"
import { fogUniforms } from "./atmosphere.js"

/**
 * @param {object} o
 * @param {number} o.size     side of the square water plane (m)
 * @param {number} o.level    water height (m)
 * @param {THREE.Texture} o.depth  depth below the surface (0–1 = 0–o.maxDepth m), one texel per terrain vertex
 * @param {{half: number, step: number, n: number}} o.grid  the terrain grid the depth texture follows
 * @param {number} o.maxDepth
 * @param {THREE.Texture} o.normals  tiling ripple normal map
 */
export function createWater({ size, level, depth, grid, maxDepth, normals, resolution = 512 }) {
  const mirrorPlane = new THREE.Plane(), normal = new THREE.Vector3(), mirrorWorld = new THREE.Vector3(), camWorld = new THREE.Vector3()
  const rotation = new THREE.Matrix4(), lookAt = new THREE.Vector3(), clipPlane = new THREE.Vector4(), view = new THREE.Vector3()
  const target = new THREE.Vector3(), q = new THREE.Vector4(), textureMatrix = new THREE.Matrix4()
  const mirrorCamera = new THREE.PerspectiveCamera()
  const rt = new THREE.WebGLRenderTarget(resolution, resolution, { type: THREE.HalfFloatType })

  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, THREE.UniformsLib.lights, {
    mirrorSampler: { value: null }, normalSampler: { value: null }, depthSampler: { value: null },
    time: { value: 0 }, textureMatrix: { value: null }, eye: { value: new THREE.Vector3() },
    sunColor: { value: new THREE.Color(1, 1, 1) }, sunDirection: { value: new THREE.Vector3(0, 1, 0) },
    bodyLight: { value: new THREE.Color(0.5, 0.5, 0.5) },
    shallowColor: { value: new THREE.Color("#3f6f5e").convertSRGBToLinear() },
    deepColor: { value: new THREE.Color("#0b2a33").convertSRGBToLinear() },
    depthMap: { value: new THREE.Vector4(grid.half, 1 / grid.step, 1 / grid.n, maxDepth) },
  }])
  Object.assign(uniforms, fogUniforms())
  uniforms.mirrorSampler.value = rt.texture
  uniforms.normalSampler.value = normals
  uniforms.depthSampler.value = depth
  uniforms.textureMatrix.value = textureMatrix

  const material = new THREE.ShaderMaterial({
    name: "LakeWater", uniforms, lights: true, fog: true, transparent: true,
    vertexShader: /* glsl */ `
      uniform mat4 textureMatrix;
      varying vec4 mirrorCoord;
      varying vec4 worldPosition;
      #include <common>
      #include <fog_pars_vertex>
      #include <shadowmap_pars_vertex>
      #include <logdepthbuf_pars_vertex>
      void main() {
        worldPosition = modelMatrix * vec4( position, 1.0 );
        mirrorCoord = textureMatrix * worldPosition;
        vec4 mvPosition = modelViewMatrix * vec4( position, 1.0 );
        gl_Position = projectionMatrix * mvPosition;
        #include <beginnormal_vertex>
        #include <defaultnormal_vertex>
        #include <logdepthbuf_vertex>
        #include <fog_vertex>
        #include <shadowmap_vertex>
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D mirrorSampler, normalSampler, depthSampler;
      uniform float time;
      uniform vec3 eye, sunColor, sunDirection, bodyLight, shallowColor, deepColor;
      uniform vec4 depthMap;
      varying vec4 mirrorCoord;
      varying vec4 worldPosition;
      #include <common>
      #include <packing>
      #include <bsdfs>
      #include <fog_pars_fragment>
      #include <logdepthbuf_pars_fragment>
      #include <lights_pars_begin>
      #include <shadowmap_pars_fragment>
      #include <shadowmask_pars_fragment>
      vec3 ripples( vec2 p ) {
        vec3 n = texture2D( normalSampler, p / 9.0 + vec2( time / 41.0, time / 59.0 ) ).xyz
               + texture2D( normalSampler, p / 13.0 - vec2( time / 53.0, -time / 67.0 ) ).xyz
               + texture2D( normalSampler, p / 61.0 + vec2( time / 233.0, time / 211.0 ) ).xyz * 0.8
               + texture2D( normalSampler, p / 3.7 + vec2( -time / 19.0, time / 23.0 ) ).xyz * 0.7;
        n = n / 3.5 * 2.0 - 1.0;
        return normalize( vec3( n.x, n.z * 3.2, n.y ) );
      }
      void main() {
        #include <logdepthbuf_fragment>
        vec2 duv = ( ( worldPosition.xz + depthMap.x ) * depthMap.y + 0.5 ) * depthMap.z;
        float depth = texture2D( depthSampler, duv ).r * depthMap.w;
        vec3 toEye = eye - worldPosition.xyz;
        float dist = length( toEye );
        vec3 V = toEye / dist;
        vec3 n = ripples( worldPosition.xz );
        // Calmer far away, so the distance doesn't shimmer.
        n = normalize( mix( n, vec3( 0.0, 1.0, 0.0 ), smoothstep( 40.0, 600.0, dist ) * 0.85 ) );
        float shadow = getShadowMask();

        vec2 distortion = n.xz * ( 0.001 + 0.5 / ( dist + 40.0 ) );
        vec3 reflection = texture2D( mirrorSampler, mirrorCoord.xy / mirrorCoord.w + distortion ).rgb;
        float cosT = clamp( dot( V, n ), 0.0, 1.0 );
        // Rough lake water never mirrors the hazy sky at full strength; at a low angle that turned it white.
        float fresnel = ( 0.02 + 0.98 * pow( 1.0 - cosT, 5.0 ) ) * 0.62;
        reflection = min( reflection, vec3( 1.4 ) ) * vec3( 0.78, 0.86, 0.92 );

        // Light coming back up out of the water: green over the shallows, near black when deep.
        float deep = smoothstep( 0.2, 5.5, depth );
        vec3 body = mix( shallowColor, deepColor, deep ) * bodyLight * mix( 0.55, 1.0, shadow );
        vec3 colour = mix( body, reflection, fresnel );

        vec3 h = normalize( sunDirection + V );
        float spec = pow( max( dot( n, h ), 0.0 ), 420.0 ) * 60.0 + pow( max( dot( n, h ), 0.0 ), 40.0 ) * 0.35;
        colour += sunColor * spec * shadow * ( 0.2 + 0.8 * fresnel );

        // Foam where the water laps the shore.
        float lap = 0.5 + 0.5 * sin( time * 1.3 + worldPosition.x * 0.11 + worldPosition.z * 0.07 );
        float foamTex = texture2D( normalSampler, worldPosition.xz / 5.0 + vec2( time / 40.0, 0.0 ) ).r;
        // Foam only in a thin lapping line at the shore, not across whole shallow flats (it read as snow).
        float foam = ( 1.0 - smoothstep( 0.0, 0.05 + 0.07 * lap, depth ) ) * smoothstep( 0.55, 0.75, foamTex + 0.1 );
        colour = mix( colour, bodyLight * 1.2, foam * 0.35 );

        // Clear at the very edge, so the shore sand shows through instead of a hard line.
        float alpha = max( smoothstep( 0.0, 0.6, depth ) * 0.92, fresnel );
        alpha = max( alpha, foam * 0.4 );
        gl_FragColor = vec4( colour, clamp( alpha, 0.0, 1.0 ) );
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2), material)
  mesh.position.y = level
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  // The plane is rotated in its geometry, so the mirror's normal is +Y in world space.
  const api = { mesh, uniforms, reflectEvery: 1 }
  let frame = 0
  mesh.onBeforeRender = (renderer, scene, camera) => {
    // A slow (software) renderer refreshes the reflection only every few frames.
    if (frame++ % api.reflectEvery !== 0) return
    mirrorWorld.setFromMatrixPosition(mesh.matrixWorld)
    camWorld.setFromMatrixPosition(camera.matrixWorld)
    normal.set(0, 1, 0)
    view.subVectors(mirrorWorld, camWorld)
    if (view.dot(normal) > 0) return
    view.reflect(normal).negate().add(mirrorWorld)
    rotation.extractRotation(camera.matrixWorld)
    lookAt.set(0, 0, -1).applyMatrix4(rotation).add(camWorld)
    target.subVectors(mirrorWorld, lookAt).reflect(normal).negate().add(mirrorWorld)
    mirrorCamera.position.copy(view)
    mirrorCamera.up.set(0, 1, 0).applyMatrix4(rotation).reflect(normal)
    mirrorCamera.lookAt(target)
    mirrorCamera.far = camera.far
    mirrorCamera.updateMatrixWorld()
    mirrorCamera.projectionMatrix.copy(camera.projectionMatrix)
    textureMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)
    textureMatrix.multiply(mirrorCamera.projectionMatrix).multiply(mirrorCamera.matrixWorldInverse)
    // Clip everything under the water out of the reflection (oblique near plane, Lengyel).
    mirrorPlane.setFromNormalAndCoplanarPoint(normal, mirrorWorld).applyMatrix4(mirrorCamera.matrixWorldInverse)
    clipPlane.set(mirrorPlane.normal.x, mirrorPlane.normal.y, mirrorPlane.normal.z, mirrorPlane.constant)
    const P = mirrorCamera.projectionMatrix.elements
    q.x = (Math.sign(clipPlane.x) + P[8]) / P[0]
    q.y = (Math.sign(clipPlane.y) + P[9]) / P[5]
    q.z = -1
    q.w = (1 + P[10]) / P[14]
    clipPlane.multiplyScalar(2 / clipPlane.dot(q))
    P[2] = clipPlane.x; P[6] = clipPlane.y; P[10] = clipPlane.z + 1; P[14] = clipPlane.w
    uniforms.eye.value.copy(camWorld)

    const prevTarget = renderer.getRenderTarget(), prevXr = renderer.xr.enabled, prevShadow = renderer.shadowMap.autoUpdate
    mesh.visible = false
    renderer.xr.enabled = false
    renderer.shadowMap.autoUpdate = false
    renderer.setRenderTarget(rt)
    renderer.state.buffers.depth.setMask(true)
    if (renderer.autoClear === false) renderer.clear()
    renderer.render(scene, mirrorCamera)
    mesh.visible = true
    renderer.xr.enabled = prevXr
    renderer.shadowMap.autoUpdate = prevShadow
    renderer.setRenderTarget(prevTarget)
    if (camera.viewport !== undefined) renderer.state.viewport(camera.viewport)
  }
  return api
}
