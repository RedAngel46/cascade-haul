// The forest: Neon's Blender trees (models/trees.glb), tens of thousands of them, instanced.
// Near trees get the full model, the middle distance a lighter one, and everything further
// a few crossed cards. Branches sway in the wind (the model's vertex red channel).
import * as THREE from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"

export const SPECIES = ["Fir", "Hemlock", "Cedar", "Alder", "Snag"]
const R0 = 120, R1 = 440, CELL = 64, REBUILD = 24

/**
 * @param {THREE.Scene} scene
 * @param {Array<[number, number, number, number, number, number, number]>} trees
 *        [x, y, z, scale, rotation, species index, tint 0–1]
 * @param {number} half  half the world size, for the cell grid
 */
export function createForest(scene, trees, half) {
  const shared = { uTime: { value: 0 }, uCenter: { value: new THREE.Vector2(1e9, 1e9) }, uR1: { value: R1 } }
  const GN = Math.ceil((half * 2) / CELL)
  const cells = new Map()
  trees.forEach((t, i) => {
    const k = Math.floor((t[2] + half) / CELL) * GN + Math.floor((t[0] + half) / CELL)
    if (!cells.has(k)) cells.set(k, [])
    cells.get(k).push(i)
  })
  const bySpecies = SPECIES.map(() => [])
  trees.forEach((t, i) => bySpecies[t[5]].push(i))

  /** Wind sway, plus (far LOD only) hiding the trees that are drawn in more detail nearby. */
  function patch(material, far) {
    const m = material.clone()
    m.alphaToCoverage = m.alphaTest > 0
    // Deeper, bluer conifer greens and a duller alder, so the forest sits back in the landscape.
    const tone = { Needles: [0.6, 0.68, 0.6], Leaves: [0.6, 0.64, 0.46], Bark_Alder: [0.6, 0.6, 0.58] }[m.name]
    if (tone) m.color.setRGB(...tone)
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared)
      sh.vertexShader = sh.vertexShader
        .replace("#include <common>", "#include <common>\nattribute float wind;\nuniform float uTime;\nuniform vec2 uCenter;\nuniform float uR1;")
        .replace("#include <begin_vertex>", `#include <begin_vertex>
          vec3 treeAt = instanceMatrix[3].xyz;
          float ph = treeAt.x * 0.043 + treeAt.z * 0.061;
          float sway = wind * ( sin( uTime * 0.9 + ph ) * 0.28 + sin( uTime * 2.1 + ph * 1.7 ) * 0.09 );
          transformed.x += sway; transformed.z += sway * 0.55;`)
      if (far) sh.vertexShader = sh.vertexShader.replace("#include <project_vertex>", `#include <project_vertex>
          if ( distance( treeAt.xz, uCenter ) < uR1 ) gl_Position = vec4( 2.0, 2.0, 2.0, 1.0 );`)
    }
    m.customProgramCacheKey = () => (far ? "tree-far" : "tree-near")
    return m
  }

  const mtx = new THREE.Matrix4(), q = new THREE.Quaternion(), pos = new THREE.Vector3(), scl = new THREE.Vector3()
  const up = new THREE.Vector3(0, 1, 0), tint = new THREE.Color()
  const place = (im, slot, t) => {
    q.setFromAxisAngle(up, t[4])
    im.setMatrixAt(slot, mtx.compose(pos.set(t[0], t[1], t[2]), q, scl.setScalar(t[3])))
    const c = t[6]
    im.setColorAt(slot, tint.setRGB(0.8 + c * 0.28, 0.84 + c * 0.22, 0.8 + c * 0.16))
  }

  const near = [], mid = [] // per species: [InstancedMesh, ...] (one per material)
  const group = new THREE.Group()
  scene.add(group)
  const ready = new GLTFLoader().loadAsync(new URL("../models/trees.glb", import.meta.url).href).then((gltf) => {
    const meshes = {}
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      const geo = o.geometry
      const col = geo.getAttribute("color")
      const w = new Float32Array(geo.attributes.position.count)
      if (col) for (let i = 0; i < w.length; i++) w[i] = col.getX(i)
      geo.setAttribute("wind", new THREE.BufferAttribute(w, 1))
      geo.deleteAttribute("color")
      // A multi-material node comes in as a group of meshes named <node>, <node>_1, …
      const name = (o.parent && o.parent !== gltf.scene ? o.parent.name : o.name).replace(/_\d+$/, "")
      ;(meshes[name] ||= []).push(o)
    })
    const matCache = new Map()
    const variant = (m, far) => {
      const key = m.uuid + far
      if (!matCache.has(key)) { m.vertexColors = false; matCache.set(key, patch(m, far)) }
      return matCache.get(key)
    }
    const make = (name, capacity, far) => (meshes[name] || []).map((o) => {
      const im = new THREE.InstancedMesh(o.geometry, variant(o.material, far), Math.max(1, capacity))
      im.instanceMatrix.setUsage(far ? THREE.StaticDrawUsage : THREE.DynamicDrawUsage)
      im.castShadow = !far
      im.receiveShadow = true
      im.count = 0
      im.frustumCulled = false
      group.add(im)
      return im
    })
    // Capacity for the near LODs: the most trees any disc of radius R1 could hold, with room to spare.
    const perCell = Math.max(...[...cells.values()].map((l) => l.length), 1)
    const span = Math.ceil(R1 / CELL) * 2 + 2
    SPECIES.forEach((s, si) => {
      const cap0 = Math.min(bySpecies[si].length, perCell * 30), cap1 = Math.min(bySpecies[si].length, perCell * span * span)
      near[si] = make(`${s}_LOD0`, cap0, false)
      mid[si] = make(`${s}_LOD1`, cap1, false)
      const far = make(`${s}_LOD2`, bySpecies[si].length, true)
      for (const im of far) {
        bySpecies[si].forEach((ti, slot) => place(im, slot, trees[ti]))
        im.count = bySpecies[si].length
        im.instanceMatrix.needsUpdate = true
        if (im.instanceColor) im.instanceColor.needsUpdate = true
      }
    })
  })

  let cx = 1e9, cz = 1e9
  function rebuild(x, z) {
    cx = x; cz = z
    shared.uCenter.value.set(x, z)
    const n0 = SPECIES.map(() => 0), n1 = SPECIES.map(() => 0)
    const ci = Math.floor((x + half) / CELL), cj = Math.floor((z + half) / CELL), rc = Math.ceil(R1 / CELL) + 1
    for (let j = cj - rc; j <= cj + rc; j++) for (let i = ci - rc; i <= ci + rc; i++) {
      if (i < 0 || j < 0 || i >= GN || j >= GN) continue
      const list = cells.get(j * GN + i)
      if (!list) continue
      for (const ti of list) {
        const t = trees[ti], d = Math.hypot(t[0] - x, t[2] - z), s = t[5]
        if (d >= R1) continue
        const set = d < R0 ? near[s] : mid[s], count = d < R0 ? n0 : n1
        if (!set.length || count[s] >= set[0].instanceMatrix.count) continue
        for (const im of set) place(im, count[s], t)
        count[s]++
      }
    }
    SPECIES.forEach((_, s) => {
      for (const [set, n] of [[near[s], n0[s]], [mid[s], n1[s]]]) for (const im of set) {
        im.count = n
        im.instanceMatrix.needsUpdate = true
        if (im.instanceColor) im.instanceColor.needsUpdate = true
      }
    })
  }

  return {
    ready, group,
    count: trees.length,
    /** Call every frame with the camera position and the elapsed time. */
    update(camPos, time) {
      shared.uTime.value = time
      if (!near.length) return
      if (Math.hypot(camPos.x - cx, camPos.z - cz) > REBUILD) rebuild(camPos.x, camPos.z)
    },
  }
}
